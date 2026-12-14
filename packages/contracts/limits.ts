export const COMMENT_LIMIT = 200;
export const INITIAL_COMMENTS = 5;
export const SPEECH_LIMIT = 500;
export const speechLength = (value: string) =>
  Array.from(value.replace(/[\p{P}\s]/gu, "")).length;
