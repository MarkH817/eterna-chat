import { useLocalStorage } from '@vueuse/core';
import log from 'loglevel';
import { defineStore } from 'pinia';
import { computed, reactive, readonly, watch } from 'vue';
import { AUTO_AWAY_OFFLINE_MESSAGE, DISPLAY_NAME_KEY, NUMERICS } from '#constants';
import type { User } from '#models';
import { getUserProfile } from '#services';
import { getColorByUid, isAnonNick, parseUid } from '#utils';
import { useIrcStore } from './irc.store';

export const useUserListStore = defineStore('userList', () => {
  const irc = useIrcStore();

  /** {nick, User} */
  const userMap = reactive(new Map<string, User>());
  function addUserInternal(user: User) {
    userMap.set(user.nick.toLocaleLowerCase(), user);
  }
  function getUserByNickInternal(nick: string): User | null {
    return userMap.get(nick.toLocaleLowerCase()) ?? null;
  }
  function getUserByUsernameInternal(username: string): User | null {
    return (
      Array.from(userMap.values()).find((u) => u.username === username.toLocaleLowerCase()) ?? null
    );
  }
  const users = computed(() => Array.from(userMap.values()));
  const whoInFlight = reactive(new Set<string>());
  function addWhoBusy(nick: string) {
    whoInFlight.add(nick.toLocaleLowerCase());
  }
  function removeWhoBusy(nick: string) {
    // Throttle `whois`/`whowas` calls by removing the flag *after* a delay
    setTimeout(() => {
      whoInFlight.delete(nick.toLocaleLowerCase());
    }, 1_000);
  }
  function isWhoBusy(nick: string) {
    return whoInFlight.has(nick.toLocaleLowerCase());
  }

  function addUser(nick: string, ident: string, account: string | null) {
    const user = getUserByNickInternal(nick);
    if (user) {
      if (account) {
        user.account = account;
        user.uid = account;
        user.color = getColorByUid(account);
      }
      return;
    }

    // Create new user to track
    const uid = account ?? parseUid(nick, ident);
    addUserInternal({
      nick,
      account,
      displayName: nick,
      username: nick.toLocaleLowerCase(),
      uid,
      status: 'offline',
      awayReason: '',
      color: getColorByUid(uid),
      profile: null,
      isFetchingProfile: false,
    });

    // Request user `display-name`
    if (!isAnonNick(nick)) {
      irc.client?.raw(`METADATA ${nick} GET ${DISPLAY_NAME_KEY}`);
    }
  }

  function setUserOffline(nick: string) {
    const user = getUserByNickInternal(nick);
    if (!user) {
      log.warn(`Tried to set user "${nick}" as offline, but they weren't in the user list.`);
      return;
    }
    user.status = 'offline';
  }

  function setUserAway(nick: string, awayReason: string) {
    const user = getUserByNickInternal(nick);
    if (!user) {
      log.warn(`Tried to mark user "${nick}" as away, but they weren't in the user list.`);
      return;
    }
    user.status = awayReason === AUTO_AWAY_OFFLINE_MESSAGE ? 'offline' : 'away';
    user.awayReason = awayReason;
  }

  function setUserOnline(nick: string) {
    const user = getUserByNickInternal(nick);
    if (!user) {
      log.warn(
        `Tried to mark user "${nick}" as back (not away), but they weren't in the user list.`,
      );
      return;
    }
    user.status = 'online';
    user.awayReason = '';
  }

  async function loadProfile(nick: string) {
    const user = getUserByNickInternal(nick);
    if (!user || user.isFetchingProfile || user.profile !== null) {
      return;
    }

    user.isFetchingProfile = true;
    try {
      const profile = await getUserProfile(user.uid);
      user.profile = profile;
    } catch (error) {
      log.error(error);
    } finally {
      user.isFetchingProfile = false;
    }
  }

  function whoWasUser(nick: string) {
    if (!isWhoBusy(nick)) {
      irc.client?.whowas(nick);
      addWhoBusy(nick);
    }
  }

  function whoIsUser(nick: string) {
    if (!isWhoBusy(nick)) {
      irc.client?.whois(nick);
      addWhoBusy(nick);
    }
  }

  watch(
    () => irc.client,
    (client) => {
      if (!client) {
        return;
      }
      // Add users who JOIN a channel or are in a channel that we JOIN
      // Remove users who QUIT
      // (Not using KICK and PART since they are channel-specific)
      client
        .on('userlist', (event) => {
          console.warn('userlist', event);
          for (const ircUser of event.users) {
            addUser(ircUser.nick, ircUser.ident, ircUser.account ?? null);
            setUserOnline(ircUser.nick);
          }
        })
        .on('wholist', (event) => {
          console.warn('wholist', event);
          for (const ircUser of event.users) {
            addUser(ircUser.nick, ircUser.ident, ircUser.account !== '' ? ircUser.account : null);
            if (ircUser.away && !isAnonNick(ircUser.nick)) {
              // Get if they're away or disconnected
              whoIsUser(ircUser.nick);
            } else {
              setUserOnline(ircUser.nick);
            }
          }
        })
        .on('join', (event) => {
          addUser(event.nick, event.ident, event.account || null);
          setUserOnline(event.nick);
        })
        .on('quit', (event) => {
          setUserOffline(event.nick);
        })
        .on('nick', (event) => {
          setUserOffline(event.nick);
          addUser(event.new_nick, event.ident, event.tags.account || null);
        })
        .on('away', (event) => {
          if (event.self) {
            return;
          }
          setUserAway(event.nick, event.message);
        })
        .on('back', (event) => {
          if (event.self) {
            return;
          }
          setUserOnline(event.nick);
        })
        .on('irc error', (event) => {
          if (event.error === 'no_such_nick') {
            setUserOffline(event.nick);
          }
        })
        .on('whois', (event) => {
          removeWhoBusy(event.nick);
          addUser(event.nick, event.ident, event.account || null);
          if (event.away) {
            setUserAway(event.nick, event.away);
          } else {
            setUserOnline(event.nick);
          }
        })
        .on('whowas', (event) => {
          removeWhoBusy(event.nick);
          addUser(event.nick, event.ident, event.account || null);
          setUserOffline(event.nick);
        })
        .on<'metadata'>('batch end metadata', (event) => {
          for (const c of event.commands) {
            if (c.command !== NUMERICS.RPL_KEYVALUE) {
              continue;
            }
            const [_, targetNick, key, __, value] = c.params;
            const user = getUserByNickInternal(targetNick);
            if (user && key === DISPLAY_NAME_KEY) {
              user.displayName = value;
              user.username = value.toLocaleLowerCase();
            }
          }
        });
    },
  );

  const ignoredUsernames = useLocalStorage('chat_ignoredUsernames', new Set<string>());
  function ignoreUser(username: string) {
    ignoredUsernames.value.add(username.toLocaleLowerCase());
  }

  function unignoreUser(username: string) {
    ignoredUsernames.value.delete(username.toLocaleLowerCase());
  }

  function unignoreAll() {
    ignoredUsernames.value = new Set<string>();
  }

  function isUsernameIgnored(username: string): boolean {
    return ignoredUsernames.value.has(username.toLocaleLowerCase());
  }

  function isNickIgnored(nick: string): boolean {
    const user = getUserByNickInternal(nick);
    if (user) {
      return ignoredUsernames.value.has(user.username);
    }
    return false;
  }

  return {
    getUserByUsername(username: string) {
      const user = getUserByUsernameInternal(username);
      return user ? readonly(user) : null;
    },
    getUserByNick(nick: string) {
      const user = getUserByNickInternal(nick);
      return user ? readonly(user) : null;
    },
    whoWasUser,
    whoIsUser,
    users,
    loadProfile,
    ignoreUser,
    unignoreUser,
    unignoreAll,
    ignoredUsernames: readonly(ignoredUsernames),
    isUsernameIgnored,
    isNickIgnored,
  };
});
