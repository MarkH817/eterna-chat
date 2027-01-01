import { DEFAULT_COLORS } from '#constants';

/**
 * Necessary in case username starts with number or hyphen,
 * which is not allowed for `nick`s
 */
const NICK_PREFIX = '_';
/** Necessary to keep total `nick` length under 32 */
const MAX_USERNAME_PORTION_LENGTH = 20;

/**
 * Creates a sanitized nick from the `username` and `uid`
 *
 * `always-on` users cannot set their own nick
 * See https://github.com/ergochat/ergo/blob/master/docs/MANUAL.md#why-cant-i-change-nicknames
 */
export function createNick(username: string, uid: string) {
  // Only allow non-reserved ASCII characters
  const sanitizedUsername = username
    .replace(/[^A-Za-z0-9_[\]\\`^{|}-]/g, '')
    .slice(0, MAX_USERNAME_PORTION_LENGTH);
  return `${NICK_PREFIX}${sanitizedUsername}-${uid}`;
}

const NICK_UID_REGEX = /^_.{0,20}-(\d+)$/;
const IDENT_UID_REGEX = /^~?(\d+)$/;
export function parseUid(nick: string, ident?: string): string {
  const nickUID = NICK_UID_REGEX.exec(nick);
  if (nickUID) {
    return nickUID[1];
  }

  // Fallback for UID in `ident` field
  const identUID = ident ? IDENT_UID_REGEX.exec(ident) : null;
  if (identUID) {
    return identUID[1];
  }
  return '0';
}

export function getColorByUid(uid: string) {
  const uidAsNumber = Number.parseInt(uid, 10);
  if (Number.isNaN(uidAsNumber) || uidAsNumber === 0) {
    // Assigning default username color
    return '#ffffff';
  }
  return DEFAULT_COLORS[uidAsNumber % DEFAULT_COLORS.length];
}

const ANON_NICK_FORMAT = /^_anonymous/i;
export function isAnonNick(nick: string): boolean {
  return ANON_NICK_FORMAT.test(nick);
}

/**
 * Get username from nick
 * @deprecated Replaced by `display-name` METADATA
 */
export function parseNick(nick: string) {
  if (nick.includes('^')) {
    // Current format: 'username^connectionId'
    return nick.split('^')[0];
  } else {
    return nick;
  }
}

/**
 * @param mask Typically form of `username^*!*@*` (ban) or `m:username^*!*@*` (muted)
 */
export function isMaskMatch(nick: string, mask: string): boolean {
  const nickMask = mask.replace(/!.+/, '');
  // Match against ban or mute mask
  const adjustedMask = `^${nickMask.replace(/^m:/, '(m:)?').replaceAll('*', '.+').replaceAll('^', '\\^')}$`;
  const maskRegex = new RegExp(adjustedMask, 'i');
  return maskRegex.test(nick);
}
