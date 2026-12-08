// Loaded into the app Replay launches on the simulator, through DYLD_INSERT_LIBRARIES. It only watches: each
// request still goes through the app's own session, settings, delegate and certificate checks. It sees the app's
// data and upload tasks, whichever API made them, and appends one JSON line per finished request to the file
// $CODUAL_REPLAY_NETLOG names. WebSocket and download tasks are left alone. Replay redacts every line again when it
// saves the run. It also keeps $CODUAL_REPLAY_NETLOG_ACTIVITY up to date: how many of those requests are under way, so
// Replay can wait for the app to finish sending before it quits it.
//
// The places it watches are the simulator's own task methods, which aren't public: when a new iOS renames them,
// nothing is hooked and the app runs as it is, with no requests recorded.
#import <Foundation/Foundation.h>
#import <objc/runtime.h>

static const NSUInteger MaxBodyBytes = 64 * 1024;
// One more than Replay keeps (MAX_ENTRIES in network-recording.ts), so Replay can tell that some were left out.
static const NSUInteger MaxEntries = 2001;
static NSUInteger entryCount;
static NSString *logPath;
static NSString *activityPath;
static NSInteger inFlight;
static dispatch_queue_t writeQueue;
// Its own queue, so a request finishing never waits on the request log for a count being written.
static dispatch_queue_t activityQueue;
static char WatchKey;

/** What one task has sent and received so far. */
@interface CodualReplayNetlogWatch : NSObject
@property NSDate *startedAt;
@property NSData *uploaded;
@property NSUInteger uploadedBytes;
@property NSMutableData *received;
@property NSUInteger receivedBytes;
@property BOOL isRecorded;
@property BOOL isInFlight;
@end

@implementation CodualReplayNetlogWatch
@end

static BOOL isWatched(id task) {
  return [task isKindOfClass:NSURLSessionDataTask.class];
}

static CodualReplayNetlogWatch *watchOf(id task) {
  CodualReplayNetlogWatch *watch = objc_getAssociatedObject(task, &WatchKey);
  if (watch != nil) return watch;
  watch = [CodualReplayNetlogWatch new];
  watch.received = [NSMutableData data];
  objc_setAssociatedObject(task, &WatchKey, watch, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  return watch;
}

static BOOL isSecretHeader(NSString *name) {
  NSString *lower = name.lowercaseString;
  NSSet *always = [NSSet setWithArray:@[ @"authorization", @"cookie", @"set-cookie", @"proxy-authorization" ]];
  return [always containsObject:lower] || [lower containsString:@"token"] || [lower containsString:@"key"] ||
         [lower containsString:@"secret"];
}

static NSDictionary *shownHeaders(NSDictionary *headers) {
  NSMutableDictionary *shown = [NSMutableDictionary dictionary];
  [headers enumerateKeysAndObjectsUsingBlock:^(id name, id value, BOOL *stop) {
    shown[[name description]] = isSecretHeader([name description]) ? @"[secret]" : [value description];
  }];
  return shown;
}

/** `gzip` or `deflate` when the body was sent compressed so; nil otherwise. */
static NSString *compression(NSString *contentEncoding) {
  NSString *encoding = [contentEncoding stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet].lowercaseString;
  return [@[ @"gzip", @"deflate" ] containsObject:encoding] ? encoding : nil;
}

// A body cut at the cap may end inside a character, so up to three bytes are dropped until it reads as UTF-8.
// A compressed body that isn't text is handed to Replay as it was sent, for Replay to decode.
static NSDictionary *bodyEntry(NSData *data, NSUInteger totalBytes, NSString *contentEncoding) {
  NSData *kept = [data subdataWithRange:NSMakeRange(0, MIN(MaxBodyBytes, data.length))];
  for (NSUInteger drop = 0; drop < 4 && drop <= kept.length; drop++) {
    NSData *part = [kept subdataWithRange:NSMakeRange(0, kept.length - drop)];
    NSString *text = [[NSString alloc] initWithData:part encoding:NSUTF8StringEncoding];
    if (text != nil)
      return @{@"kind" : @"text", @"text" : text, @"bytes" : @(totalBytes), @"truncated" : totalBytes > part.length ? @YES : @NO};
    if (totalBytes == kept.length) break;
  }
  NSString *encoding = compression(contentEncoding);
  if (encoding != nil)
    return @{@"kind" : @"compressed", @"encoding" : encoding, @"base64" : [kept base64EncodedStringWithOptions:0], @"bytes" : @(totalBytes)};
  return @{@"kind" : @"binary", @"bytes" : @(totalBytes)};
}

static void writeLine(NSData *json) {
  FILE *file = fopen(logPath.fileSystemRepresentation, "a");
  if (file == NULL) return;
  fwrite(json.bytes, 1, json.length, file);
  fputc('\n', file);
  fclose(file);
}

static void appendLine(NSDictionary *entry) {
  NSData *json = [NSJSONSerialization dataWithJSONObject:entry options:0 error:nil];
  if (json == nil) return;
  dispatch_sync(writeQueue, ^{
    if (entryCount >= MaxEntries) return;
    entryCount++;
    writeLine(json);
  });
}

// Replaced whole, never appended to, so Replay never reads a count that is half written.
static void writeActivity(void) {
  NSString *json = [NSString stringWithFormat:@"{\"inFlight\":%ld,\"changedAt\":%.0f}", (long)inFlight,
                                              floor(NSDate.date.timeIntervalSince1970 * 1000)];
  [[json dataUsingEncoding:NSUTF8StringEncoding] writeToFile:activityPath atomically:YES];
}

/** Adds `change` (1 or -1) to the requests under way, without the app's queues waiting for it. */
static void changeInFlight(NSInteger change) {
  if (activityPath == nil) return;
  dispatch_async(activityQueue, ^{
    inFlight += change;
    writeActivity();
  });
}

// A body sent as a stream isn't read, since the stream is the app's and can be read only once.
static void record(NSURLSessionTask *task, CodualReplayNetlogWatch *watch, NSError *error) {
  NSURLRequest *sent = task.originalRequest;
  NSData *body = watch.uploaded ?: sent.HTTPBody;
  NSUInteger bodyBytes = watch.uploaded != nil ? watch.uploadedBytes : body.length;
  NSMutableDictionary *request = [@{@"headers" : shownHeaders(sent.allHTTPHeaderFields ?: @{})} mutableCopy];
  if (bodyBytes > 0) request[@"body"] = bodyEntry(body, bodyBytes, [sent valueForHTTPHeaderField:@"Content-Encoding"]);
  NSHTTPURLResponse *response = [task.response isKindOfClass:NSHTTPURLResponse.class] ? (NSHTTPURLResponse *)task.response : nil;
  NSMutableDictionary *outcome;
  if (error != nil || response == nil) {
    outcome = [@{@"kind" : @"failed", @"error" : error.localizedDescription ?: @"No response."} mutableCopy];
  } else {
    outcome = [@{@"kind" : @"response", @"status" : @(response.statusCode),
                 @"headers" : shownHeaders(response.allHeaderFields ?: @{})} mutableCopy];
    if (watch.receivedBytes > 0)
      outcome[@"body"] = bodyEntry(watch.received, watch.receivedBytes, [response valueForHTTPHeaderField:@"Content-Encoding"]);
  }
  NSDate *startedAt = watch.startedAt ?: [NSDate date];
  appendLine(@{
    @"startedAt" : @(floor(startedAt.timeIntervalSince1970 * 1000)),
    @"durationMs" : @(floor(-startedAt.timeIntervalSinceNow * 1000)),
    @"method" : sent.HTTPMethod ?: @"GET",
    @"url" : sent.URL.absoluteString ?: @"",
    @"request" : request,
    @"outcome" : outcome,
  });
}

/** A method's argument and return types, such as `v@:@@`, without the offsets its encoding also holds. */
static NSString *typesOf(Method method) {
  NSString *encoding = @(method_getTypeEncoding(method));
  return [[encoding componentsSeparatedByCharactersInSet:NSCharacterSet.decimalDigitCharacterSet] componentsJoinedByString:@""];
}

/** Whether the class has the method, taking and returning `types`. */
static BOOL isWatchable(Class owner, SEL selector, NSString *types) {
  Method method = class_getInstanceMethod(owner, selector);
  return method != NULL && [typesOf(method) isEqualToString:types];
}

/**
 * Puts the block `wrap` makes in the method's place; the block calls the method's own code with the same values.
 * A method that isn't there, or doesn't take and return `types`, is left alone.
 */
static void watchMethod(Class owner, SEL selector, NSString *types, id (^wrap)(IMP original)) {
  if (!isWatchable(owner, selector, types)) return;
  Method method = class_getInstanceMethod(owner, selector);
  method_setImplementation(method, imp_implementationWithBlock(wrap(method_getImplementation(method))));
}

/** Watching never stops the app's own work: a failure while watching only loses that request. */
static void safely(void (^watching)(void)) {
  @try {
    watching();
  } @catch (id ignored) {
  }
}

static void watchTasks(Class taskClass) {
  watchMethod(taskClass, NSSelectorFromString(@"_onqueue_resume"), @"v@:", ^id(IMP original) {
    return ^(NSURLSessionTask *task) {
      safely(^{
        if (!isWatched(task) || watchOf(task).startedAt != nil) return;
        watchOf(task).startedAt = [NSDate date];
        watchOf(task).isInFlight = YES;
        changeInFlight(1);
      });
      ((void (*)(id, SEL))original)(task, NSSelectorFromString(@"_onqueue_resume"));
    };
  });
  watchMethod(taskClass, NSSelectorFromString(@"_onqueue_didReceiveDispatchData:completion:"), @"v@:@@?", ^id(IMP original) {
    return ^(NSURLSessionTask *task, dispatch_data_t data, id completion) {
      safely(^{
        if (!isWatched(task) || data == nil) return;
        CodualReplayNetlogWatch *watch = watchOf(task);
        watch.receivedBytes += dispatch_data_get_size(data);
        dispatch_data_apply(data, ^bool(dispatch_data_t region, size_t offset, const void *bytes, size_t size) {
          NSUInteger room = MaxBodyBytes - MIN(MaxBodyBytes, watch.received.length);
          [watch.received appendBytes:bytes length:MIN(room, size)];
          return room > size;
        });
      });
      ((void (*)(id, SEL, dispatch_data_t, id))original)(
          task, NSSelectorFromString(@"_onqueue_didReceiveDispatchData:completion:"), data, completion);
    };
  });
  watchMethod(taskClass, NSSelectorFromString(@"_onqueue_didFinishWithError:"), @"v@:@", ^id(IMP original) {
    return ^(NSURLSessionTask *task, NSError *error) {
      safely(^{
        // A cancelled task can be told it finished twice.
        if (!isWatched(task) || watchOf(task).isRecorded) return;
        CodualReplayNetlogWatch *watch = watchOf(task);
        watch.isRecorded = YES;
        // Counted first, so a request that fails to be recorded still ends.
        if (watch.isInFlight) changeInFlight(-1);
        watch.isInFlight = NO;
        record(task, watch, error);
        watch.received = nil;
        watch.uploaded = nil;
      });
      ((void (*)(id, SEL, NSError *))original)(task, NSSelectorFromString(@"_onqueue_didFinishWithError:"), error);
    };
  });
}

// An upload's body is handed to the session beside the request, so it is kept with the task.
static id keepUpload(id task, NSData *data) {
  safely(^{
    if (!isWatched(task)) return;
    watchOf(task).uploaded = [data subdataWithRange:NSMakeRange(0, MIN(MaxBodyBytes, data.length))];
    watchOf(task).uploadedBytes = data.length;
  });
  return task;
}

static void watchUploads(Class sessionClass) {
  SEL plain = @selector(uploadTaskWithRequest:fromData:);
  watchMethod(sessionClass, plain, @"@@:@@", ^id(IMP original) {
    return ^id(id session, NSURLRequest *request, NSData *data) {
      return keepUpload(((id (*)(id, SEL, id, id))original)(session, plain, request, data), data);
    };
  });
  SEL handled = @selector(uploadTaskWithRequest:fromData:completionHandler:);
  watchMethod(sessionClass, handled, @"@@:@@@?", ^id(IMP original) {
    return ^id(id session, NSURLRequest *request, NSData *data, id handler) {
      return keepUpload(((id (*)(id, SEL, id, id, id))original)(session, handled, request, data, handler), data);
    };
  });
  // What async uploads go through.
  SEL delegated = NSSelectorFromString(@"_uploadTaskWithRequest:fromData:delegate:completionHandler:");
  watchMethod(sessionClass, delegated, @"@@:@@@@?", ^id(IMP original) {
    return ^id(id session, NSURLRequest *request, NSData *data, id delegate, id handler) {
      id task = ((id (*)(id, SEL, id, id, id, id))original)(session, delegated, request, data, delegate, handler);
      return keepUpload(task, data);
    };
  });
}

/** Whether every task method `watchTasks` needs is there, as it expects; without all of them it watches none. */
static BOOL canWatchTasks(Class taskClass) {
  return isWatchable(taskClass, NSSelectorFromString(@"_onqueue_resume"), @"v@:") &&
         isWatchable(taskClass, NSSelectorFromString(@"_onqueue_didReceiveDispatchData:completion:"), @"v@:@@?") &&
         isWatchable(taskClass, NSSelectorFromString(@"_onqueue_didFinishWithError:"), @"v@:@");
}

// The file's first line tells Replay whether requests are watched, so no requests and no watching read differently.
__attribute__((constructor)) static void startNetlog(void) {
  const char *path = getenv("CODUAL_REPLAY_NETLOG");
  if (path == NULL) return;
  logPath = [NSString stringWithUTF8String:path];
  const char *activity = getenv("CODUAL_REPLAY_NETLOG_ACTIVITY");
  if (activity != NULL) activityPath = [NSString stringWithUTF8String:activity];
  writeQueue = dispatch_queue_create("ai.codual.replay.netlog", DISPATCH_QUEUE_SERIAL);
  activityQueue = dispatch_queue_create("ai.codual.replay.netlog.activity", DISPATCH_QUEUE_SERIAL);
  Class taskClass = objc_getClass("__NSCFLocalDataTask");
  Class sessionClass = objc_getClass("__NSURLSessionLocal");
  BOOL canWatch = taskClass != nil && sessionClass != nil && canWatchTasks(taskClass);
  writeLine([canWatch ? @"{\"netlog\":\"watching\"}" : @"{\"netlog\":\"unsupported\"}" dataUsingEncoding:NSUTF8StringEncoding]);
  if (!canWatch) return;
  if (activityPath != nil) writeActivity();
  watchTasks(taskClass);
  watchUploads(sessionClass);
}
