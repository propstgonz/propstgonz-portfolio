declare namespace App {
  interface Locals {
    /** Id of this page view: the page carries it, and the consent banner sends it back */
    visit: string;
    /** Language the page is wanted in; undefined: as it is written */
    lang?: string;
  }
}
