// jsdom ships without types; state.ts only needs its DOMParser.
declare module "jsdom" {
  export class JSDOM {
    constructor(html?: string);
    window: Window & typeof globalThis;
  }
}
