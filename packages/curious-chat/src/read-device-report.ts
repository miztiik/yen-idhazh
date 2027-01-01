/** What can this browser's machine run? */
import type { DeviceReport } from "./declare-chat-export";

/** The parts of `navigator` read here, so a test can stand in for a browser. */
export interface DeviceNavigator {
  userAgent: string;
  userAgentData?: { mobile?: boolean };
  maxTouchPoints?: number;
  gpu?: {
    requestAdapter(): Promise<{
      features: { has(name: string): boolean };
      limits: { maxStorageBufferBindingSize: number };
      info?: { vendor?: string; architecture?: string };
    } | null>;
  };
}

export async function readDeviceReport(browser: DeviceNavigator): Promise<DeviceReport> {
  const userAgent = browser.userAgent;
  // iPadOS asks for desktop pages with a Mac user agent; only its touch screen gives it away.
  const mobile = browser.userAgentData?.mobile
    ?? (/Android|iPhone|iPad|iPod|Mobi/i.test(userAgent)
      || (/Macintosh/.test(userAgent) && (browser.maxTouchPoints ?? 0) > 1));
  // Windows ignores powerPreference and reports every request. The runtime and
  // this probe use the browser's default adapter, so their limits stay aligned.
  const adapter = await browser.gpu?.requestAdapter().catch(() => null);
  return {
    user_agent: userAgent,
    mobile,
    webgpu: Boolean(adapter),
    shader_f16: adapter?.features.has("shader-f16") ?? false,
    max_binding_bytes: adapter?.limits.maxStorageBufferBindingSize ?? 0,
    gpu: adapter ? { vendor: adapter.info?.vendor ?? "", architecture: adapter.info?.architecture ?? "" } : null,
  };
}
