// Browser globals that pages attach at runtime and shared modules read
// defensively (always behind a typeof check).
export {};

declare global {
  interface Window {
    /** Toast helper installed by some pages; optional everywhere else. */
    showToast?: (message: string, tone?: string, detail?: string) => void;
  }
}
