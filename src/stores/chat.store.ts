import type { Tags } from 'irc-framework';
import { defineStore } from 'pinia';
import { createCommandRegistry } from '#commands';
import { CODE_OF_CONDUCT_MESSAGE } from '#constants';
import type { MessageType } from '#models';
import { useChannelStore } from './channel.store';
import { useIrcStore } from './irc.store';
import { useNotificationsStore } from './notifications.store';
import { useOperatorStore } from './operator.store';
import { useProfileStore } from './profile.store';
import { useSettingsStore } from './settings.store';
import { useUserListStore } from './user-list.store';

export const useChatStore = defineStore('chat', () => {
  const channel = useChannelStore();
  const irc = useIrcStore();
  const notifications = useNotificationsStore();
  const operator = useOperatorStore();
  const profile = useProfileStore();
  const settings = useSettingsStore();
  const userList = useUserListStore();

  const commandRegistry = createCommandRegistry();

  function sendMessage(
    channelOrNick: string,
    text: string,
    type: Exclude<MessageType, 'system'> = 'privmsg',
  ) {
    if (!irc.client) {
      return;
    }

    const targetChannel = channel.getChannel(channelOrNick);
    if (targetChannel && targetChannel.banStatus !== 'normal') {
      channel.addSystemMessage(`You cannot chat here. You have been ${targetChannel.banStatus}.`);
      channel.addSystemMessage(CODE_OF_CONDUCT_MESSAGE);
      return;
    }

    if (!channelOrNick.startsWith('#')) {
      // If it's a user's `nick`, only send if they are online
      const targetUser = userList.getUserByNick(channelOrNick);
      if (!targetUser || targetUser.status === 'offline') {
        // Do not attempt to send message if the user is offline
        channel.addSystemMessage(`${channelOrNick} is currently offline.`);
        return;
      }
    }

    // Add necessary metadata for pending messages
    const tags: Tags = {};
    const pendingId = channel.addPendingMessage(channelOrNick, text, type);
    tags['label'] = pendingId;

    switch (type) {
      case 'notice':
        irc.client.notice(channelOrNick, text, tags);
        break;
      case 'action':
        // Temporary until https://github.com/kiwiirc/irc-framework/pull/411 is merged
        // ^ will be adding the `tags` param to `client.action()`
        irc.client.say(channelOrNick, `\u0001ACTION ${text}\u0001`, tags);
        break;
      default:
        irc.client.say(channelOrNick, text, tags);
        break;
    }
  }

  function handleUserInput(rawInput: string, messageOnly = false) {
    const isCommand = rawInput.startsWith('/');

    if (isCommand && !messageOnly) {
      const [rawCommand, ...args] = rawInput.split(/\s+/g).filter((text) => text.length > 0);
      // Remove `/` for matching against registry
      const commandName = rawCommand.substring(1).toLowerCase();
      const handler = commandRegistry.get(commandName);
      if (handler) {
        if (handler.requiresOperator && !irc.isOperator) {
          // Check if user is operator for operator-only commands
          channel.addSystemMessage(`You need to be an operator to run: "/${commandName}"`);
          return;
        }

        handler.execute({
          currentChannel: channel.currentChannelName,
          args,
          fullText: args.join(' '),
          sendMessage,
          stores: {
            channel,
            irc,
            notifications,
            operator,
            profile,
            settings,
            userList,
          },
        });
      } else {
        channel.addSystemMessage(`/${commandName} is not a recognized command.`);
      }
    } else {
      sendMessage(channel.currentChannelName, rawInput, 'privmsg');
    }
  }

  return { handleUserInput };
});
