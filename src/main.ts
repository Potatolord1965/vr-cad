import { App } from "./app/app";

const app = new App();
// Handy for debugging from the console.
(window as unknown as { app: App }).app = app;
