import type { Settings } from "./model.js";

/** A copy of `settings` safe to log: each token or key is replaced by "<set>" or "". */
export function redactSettings(settings: Settings): Settings {
  const hide = (secret: string) => (secret ? "<set>" : "");
  return {
    ...settings,
    discogsToken: hide(settings.discogsToken),
    europeanaKey: hide(settings.europeanaKey),
    freesoundKey: hide(settings.freesoundKey),
  };
}
