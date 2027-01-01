import { describe, expect, it } from 'vitest';
import { createNick, isMaskMatch, parseNick, parseUid } from './user.util';

describe('user', () => {
  it('creates valid nick', () => {
    expect(createNick('a-user', '123')).toBe('_a-user-123');
    expect(createNick('-some-user-', '456')).toBe('_-some-user--456');
    expect(createNick('AVeryLongUsernameThatWouldUsuallyBeTrouble', '789')).toBe(
      '_AVeryLongUsernameTha-789',
    );
    expect(createNick(">.<'", '1230')).toBe('_-1230');
  });

  it('parses uid from nick', () => {
    expect(parseUid('_a-user-123')).toBe('123');
    expect(parseUid('_-some-user--456')).toBe('456');
    expect(parseUid('_AVeryLongUsernameTha-789')).toBe('789');
    expect(parseUid('_-1230')).toBe('1230');
    expect(parseUid('Anonymous-189899')).toBe('0');
  });

  it('parses UID from ident if using former nick format', () => {
    expect(parseUid('Anonymous^12', 'anon')).toBe('0');
    expect(parseUid('AnotherUser^24', '~987')).toBe('987');
    expect(parseUid('AnotherUser^25', '67890')).toBe('67890');
  });

  it('parses username from nick', () => {
    expect(parseNick('AnotherUser')).toBe('AnotherUser');
    expect(parseNick('Anonymous^12')).toBe('Anonymous');
  });

  it('matches masks', () => {
    expect(isMaskMatch('anonymous^24', 'anonymous^*!*@*')).toBe(true);
    expect(isMaskMatch('AnotherUser^25', 'm:AnotherUser^*!*@*')).toBe(true);
  });
});
