// Minimal ambient declarations for the WeChat mini program runtime, enough for `npm run typecheck`.
declare const wx: any;
declare function Page(options: any): void;
declare function Component(options: any): void;
declare function App(options: any): void;
declare function getApp(): any;

interface MiniRequire {
  (path: string): any;
  async?: (path: string) => Promise<any>;
}
declare const require: MiniRequire;
declare const module: { exports: any };

interface Error {
  code?: string;
}
