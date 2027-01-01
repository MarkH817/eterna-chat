import { defineStore } from 'pinia';
import { watch } from 'vue';
import { AVAILABLE_CHANNELS, OPERATOR_NOTIFICATION_CHANNEL } from '#constants';
import { useChannelStore } from './channel.store';
import { useIrcStore } from './irc.store';

export const useOperatorStore = defineStore('operator', () => {
  const channel = useChannelStore();
  const irc = useIrcStore();

  function signIn(username: string, password: string) {
    if (!irc.client || irc.isOperator) {
      return;
    }
    irc.client.raw(`OPER ${username} ${password}`);
  }

  /**
   * Temporarily join a channel to perform a task, if needed.
   */
  function temporaryJoin(channelName: string, cb: () => void) {
    const isJoined = channel.channelNameList.includes(channelName.toLocaleLowerCase());
    if (!isJoined) {
      irc.client?.raw('SAJOIN', channelName);
    }
    cb();
    if (!isJoined) {
      // Adding delay to account for action being echoed back to self
      setTimeout(() => {
        channel.leaveChannel(channelName);
      }, 200);
    }
  }

  function notice(targetChannels: readonly string[], message: string) {
    if (!irc.client || !irc.isOperator) {
      return;
    }

    for (const targetChannel of targetChannels) {
      temporaryJoin(targetChannel, () => {
        irc.client!.notice(targetChannel, message);
      });
    }
  }

  function kick(nick: string, targetChannels: readonly string[], reason: string = '') {
    if (!irc.client || !irc.isOperator || targetChannels.length === 0) {
      return;
    }
    for (const targetChannel of targetChannels) {
      temporaryJoin(targetChannel, () => {
        irc.client!.raw('KICK', targetChannel, nick, reason ? `:${reason}` : '');
      });
    }
  }

  function addBanMask(mask: string, targetChannels: readonly string[]) {
    if (!irc.client) {
      return;
    } else if (!irc.isOperator) {
      channel.addSystemMessage('You currently are not an operator.');
      return;
    } else if (mask.length === 0) {
      channel.addSystemMessage('You need to provide a ban mask.');
      return;
    } else if (targetChannels.length === 0) {
      channel.addSystemMessage('You need to provide channels to apply the ban mask.');
      return;
    }

    for (const targetChannel of targetChannels) {
      // Using SAMODE to allow bans without joining target channel
      irc.client.raw('SAMODE', targetChannel, '+b', mask);
    }
  }

  function removeBanMask(mask: string, targetChannels: readonly string[]) {
    if (!irc.client) {
      return;
    } else if (!irc.isOperator) {
      channel.addSystemMessage('You currently are not an operator.');
      return;
    } else if (mask.length === 0) {
      channel.addSystemMessage('You need to provide a ban mask to remove.');
      return;
    } else if (targetChannels.length === 0) {
      channel.addSystemMessage('You need to provide channels to remove the ban mask.');
      return;
    }

    for (const targetChannel of targetChannels) {
      // Using SAMODE to remove bans without joining target channel
      irc.client.raw('SAMODE', targetChannel, '-b', mask);
    }
  }

  function ban(nick: string, targetChannels: readonly string[]) {
    if (nick === '*') {
      channel.addSystemMessage(`**Careful!** Passing (*) in the nick parameter will ban everyone.`);
      return;
    }

    // Ban by nick mask
    addBanMask(`${nick}!*@*`, targetChannels);
  }

  function unban(nick: string, targetChannels: readonly string[]) {
    if (nick === '*') {
      channel.addSystemMessage(`Passing (*) in the nick parameter will unban everyone.`);
      return;
    }

    // Unban by nick mask
    removeBanMask(`${nick}!*@*`, targetChannels);
  }

  function addMuteMask(mask: string, targetChannels: readonly string[]) {
    if (!irc.client) {
      return;
    } else if (!irc.isOperator) {
      channel.addSystemMessage('You currently are not an operator.');
      return;
    } else if (mask.length === 0) {
      channel.addSystemMessage('You need to provide a mute mask.');
      return;
    }

    // See https://github.com/ergochat/ergo/blob/master/docs/MANUAL.md#extended-bans
    addBanMask(`m:${mask}`, targetChannels);
  }

  function removeMuteMask(mask: string, targetChannels: readonly string[]) {
    if (!irc.client) {
      return;
    } else if (!irc.isOperator) {
      channel.addSystemMessage('You currently are not an operator.');
      return;
    } else if (mask.length === 0) {
      channel.addSystemMessage('You need to provide a mute mask to remove.');
      return;
    }

    // See https://github.com/ergochat/ergo/blob/master/docs/MANUAL.md#extended-bans
    removeBanMask(`m:${mask}`, targetChannels);
  }

  function mute(nick: string, targetChannels: readonly string[]) {
    if (nick === '*') {
      channel.addSystemMessage(
        `**Careful!** Passing (*) in the nick parameter will mute everyone.`,
      );
      return;
    }

    // Mute by nick
    addMuteMask(`${nick}!*@*`, targetChannels);
  }

  function unmute(nick: string, targetChannels: readonly string[]) {
    if (nick === '*') {
      channel.addSystemMessage(`Passing (*) in the nick parameter will unmute everyone.`);
      return;
    }

    // Unmute by nick
    removeMuteMask(`${nick}!*@*`, targetChannels);
  }

  function getBanList() {
    if (!irc.client) {
      return;
    } else if (!irc.isOperator) {
      channel.addSystemMessage('You currently are not an operator.');
      return;
    }

    for (const channelName of channel.channelNameList) {
      if (!channelName.startsWith('#')) {
        continue;
      }
      irc.client.banlist(channelName);
    }
  }

  watch(
    () => irc.client,
    (client) => {
      if (!client) {
        return;
      }

      client.on('banlist', (event) => {
        if (!irc.isOperator) {
          return;
        }
        if (event.bans.length === 0) {
          channel.addSystemMessage(`No bans in ${event.channel}`);
        } else {
          channel.addSystemMessage(
            `Users banned from ${event.channel}: ${event.bans.map((b) => b.banned.replaceAll('*', '\\*'))}`,
          );
        }
      });
    },
  );
  watch(
    () => irc.isOperator,
    (isOperator, wasOperator) => {
      if (isOperator) {
        channel.addSystemMessage('You are now an operator.');

        // Allow operator to join the channel
        irc.client?.raw('SAJOIN', OPERATOR_NOTIFICATION_CHANNEL);
        channel.joinChannel(OPERATOR_NOTIFICATION_CHANNEL, { force: true, skipNavigation: true });
      } else {
        channel.leaveChannel(OPERATOR_NOTIFICATION_CHANNEL);

        if (wasOperator) {
          // Occurs when reconnecting
          channel.addSystemMessage('You are no longer an operator.');
        }
      }
    },
    { immediate: true },
  );
  watch(
    () => irc.isOperator,
    (isOperator) => {
      if (!isOperator) {
        return;
      }

      // Add channel operator permissions if a server-wide operator
      AVAILABLE_CHANNELS.forEach((channel) => {
        irc.client?.raw('SAMODE', channel, '+o', irc.currentUser.nick);
      });
    },
  );

  return {
    signIn,
    notice,
    kick,
    getBanList,
    addBanMask,
    removeBanMask,
    ban,
    unban,
    addMuteMask,
    removeMuteMask,
    mute,
    unmute,
  };
});
