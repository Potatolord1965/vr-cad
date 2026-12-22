import { App } from "./app/app";

try {
  // Handy for debugging from the console.
  (window as unknown as { app: App }).app = new App();
} catch (error) {
  document.querySelector("#loading")!.textContent = `VR CAD could not start: ${(error as Error).message}`;
  throw error;
}
