/**
 * True in the build for your phone (vite.phone.config.ts). It shows the same
 * interface without the actions that change your Mac: its server refuses those.
 */
export const PHONE = import.meta.env?.MODE === "phone";

/** Sent when the server refuses the stream: the phone may have been removed. */
export const REFUSED = "ward:refused";
