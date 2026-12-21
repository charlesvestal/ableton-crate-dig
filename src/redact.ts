import type { Settings } from "./model.js";

/** A copy of `settings` safe to log: each token or key is replaced by "<set>" or "". */
export function redactSettings(settings: Settings): Settings {
  const hide = (secret: string) => (secret ? "<set>" : "");
  const auth = settings.freesoundAuth;
  return {
    ...settings,
    discogsToken: hide(settings.discogsToken),
    europeanaKey: hide(settings.europeanaKey),
    freesoundKey: hide(settings.freesoundKey),
    ...(auth ? { freesoundAuth: { ...auth, accessToken: hide(auth.accessToken), refreshToken: hide(auth.refreshToken) } } : {}),
  };
}
