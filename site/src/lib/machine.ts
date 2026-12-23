export type BuildId = "windows" | "mac-arm" | "mac-intel" | "linux" | "linux-arm" | "phone";

interface UserAgentData {
  getHighEntropyValues(hints: string[]): Promise<{ architecture?: string }>;
}

/** Macs all claim to be Intel in the user agent, but the graphics card tells the truth. */
function appleGraphics(): boolean | null {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    if (!gl || !info) return null;
    const name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    if (/apple/i.test(name)) return true;
    return /intel|amd|radeon|nvidia/i.test(name) ? false : null;
  } catch {
    return null;
  }
}

/** The best guess at which build runs here. Worked out in the browser and never sent anywhere. */
export async function guessBuild(): Promise<BuildId | null> {
  const agent = navigator.userAgent;
  const touchMac = /Macintosh/.test(agent) && navigator.maxTouchPoints > 1;
  if (touchMac || /Android|iPhone|iPad|iPod/.test(agent)) return "phone";
  let architecture = "";
  try {
    const data = (navigator as { userAgentData?: UserAgentData }).userAgentData;
    architecture = (await data?.getHighEntropyValues(["architecture"]))?.architecture ?? "";
  } catch {
    // Not every browser says.
  }
  if (/Windows/.test(agent)) return "windows";
  if (/Macintosh/.test(agent)) {
    if (architecture) return architecture === "arm" ? "mac-arm" : "mac-intel";
    return appleGraphics() === false ? "mac-intel" : "mac-arm";
  }
  if (/Linux|X11/.test(agent)) return architecture === "arm" || /aarch64|arm64/.test(agent) ? "linux-arm" : "linux";
  return null;
}
