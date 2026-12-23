// Loaded into the app Replay launches on the simulator, through DYLD_INSERT_LIBRARIES. It does nothing until asked:
// each time the Darwin notification $CODUAL_REPLAY_SCREENS_ASK names is posted, it writes the key window's view
// controllers, as UIKit prints them, to the file $CODUAL_REPLAY_SCREENS names.
//
// The list comes from UIKit's _printHierarchy, which isn't public: when a new iOS removes it, Replay gets no
// answer and the app runs as it is.
#import <UIKit/UIKit.h>
#include <notify.h>

@interface UIViewController (CodualReplayScreenNames)
- (NSString *)_printHierarchy;
@end

// The key window of a scene on screen: on an iPad, each open window of the app is a scene with its own key window.
// One under a system alert is inactive but still on screen.
static UIWindow *keyWindow(void) {
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:UIWindowScene.class]) continue;
    BOOL isOnScreen = scene.activationState == UISceneActivationStateForegroundActive ||
                      scene.activationState == UISceneActivationStateForegroundInactive;
    if (!isOnScreen) continue;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      if (window.isKeyWindow) return window;
    }
  }
  return nil;
}

__attribute__((constructor)) static void start(void) {
  NSDictionary<NSString *, NSString *> *environment = NSProcessInfo.processInfo.environment;
  NSString *file = environment[@"CODUAL_REPLAY_SCREENS"];
  NSString *ask = environment[@"CODUAL_REPLAY_SCREENS_ASK"];
  if (file == nil || ask == nil) return;
  int token;
  // On the main queue, since UIKit is only read there.
  notify_register_dispatch(ask.UTF8String, &token, dispatch_get_main_queue(), ^(int _) {
    UIViewController *root = keyWindow().rootViewController;
    if (![root respondsToSelector:@selector(_printHierarchy)]) return;
    // Written whole under another name, then moved into place, so Replay never reads half of it.
    [[root _printHierarchy] writeToFile:file atomically:YES encoding:NSUTF8StringEncoding error:nil];
  });
}
