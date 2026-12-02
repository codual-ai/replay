/**
 * What to install or select when a tool Replay started failed because Xcode isn't there, in the runner's own words
 * for the tools it runs; undefined for any other failure.
 */
export function adviseOnXcode(tool: string, stderr: string): string | undefined {
  const said = stderr.toLowerCase();
  const isMissing =
    said.includes(`spawn ${tool.toLowerCase()} enoent`) ||
    said.includes("no developer tools were found") ||
    said.includes("invalid active developer path");
  if (isMissing)
    return `${tool} wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.`;
  const hasOnlyCommandLineTools =
    said.includes("is a command line tools instance") || said.includes('unable to find utility "simctl"');
  if (hasOnlyCommandLineTools)
    return `${tool} needs the full Xcode, not only its command-line tools. Install Xcode, then run sudo xcode-select -s /Applications/Xcode.app.`;
  return undefined;
}
