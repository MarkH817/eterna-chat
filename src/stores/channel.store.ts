import { useLocalStorage, useWindowFocus } from '@vueuse/core';
import type { MessageEventArgs, TagMessageEvent } from 'irc-framework';
import log from 'loglevel';
import { defineStore } from 'pinia';
import { computed, reactive, readonly, watch } from 'vue';
import {
  CODE_OF_CONDUCT_MESSAGE,
  DEFAULT_CHANNELS,
  OPERATOR_NOTIFICATION_CHANNEL,
} from '#constants';
import type { Channel, Message, MessageType } from '#models';
import {
  containsWords,
  highlightWords,
  isCaseInsensitiveMatch,
  isDefaultChannel,
  isMaskMatch,
  sortedInsert,
} from '#utils';
import { useIrcStore } from './irc.store';
import { useNotificationsStore } from './notifications.store';
import { useSettingsStore } from './settings.store';
import { useUserListStore } from './user-list.store';

export const useChannelStore = defineStore('channel', () => {
  const irc = useIrcStore();
  const notifications = useNotificationsStore();
  const userList = useUserListStore();
  const settings = useSettingsStore();

  const isFocusedWindow = useWindowFocus();
  const channelMap = reactive(new Map<string, Channel>());
  function addChannelInternal(channel: Channel) {
    channelMap.set(channel.name.toLocaleLowerCase(), channel);
  }
  function getChannelInternal(channelOrNick: string): Channel | null {
    return channelMap.get(channelOrNick.toLocaleLowerCase()) ?? null;
  }

  const channelNameList = computed(() => Array.from(channelMap.keys()));
  const channelList = computed(() => Array.from(channelMap.values()));
  const joinedChannels = useLocalStorage<Set<string>>(
    'chat_joinedChannels',
    new Set(DEFAULT_CHANNELS),
  );
  const currentChannelName = useLocalStorage<string>(
    'chat_currentChannelName',
    Array.from(DEFAULT_CHANNELS)[0],
  );

  const currentChannel = computed(() => {
    const channel = channelMap.get(currentChannelName.value);
    return channel ? readonly(channel) : null;
  });
  const currentMessages = computed(() => currentChannel.value?.messages ?? []);
  const hasNotification = computed(() =>
    Array.from(channelMap.values()).some((c) => c.hasNotification),
  );
  const hasMention = computed(() => Array.from(channelMap.values()).some((c) => c.hasMention));

  const silencedChannels = useLocalStorage<Set<string>>('chat_silencedChannels', new Set<string>());

  /**
   * Gets channel from list.
   * Adds channel if not previously tracked.
   */
  function createOrGetChannel(channelOrNick: string): Channel {
    const channel = getChannelInternal(channelOrNick);
    if (channel) {
      return channel;
    }

    let displayName = channelOrNick;
    if (!channelOrNick.startsWith('#')) {
      // Get user's display-name
      const user = userList.getUserByNick(channelOrNick);
      if (user) {
        displayName = user.displayName;
      }
    }

    // Add new channel if not found
    addChannelInternal({
      name: channelOrNick.toLocaleLowerCase(),
      displayName,
      banStatus: 'normal',
      messages: [],
      usersTyping: new Set(),
      notificationsEnabled: !silencedChannels.value.has(channelOrNick.toLocaleLowerCase()),
      hasMention: false,
      hasNotification: false,
    });
    return getChannelInternal(channelOrNick)!;
  }

  function toggleChannelNotifications(channelOrNick: string, force?: boolean) {
    const channel = getChannelInternal(channelOrNick);
    if (!channel) {
      return;
    }

    if (force || !channel.notificationsEnabled) {
      channel.notificationsEnabled = true;
      silencedChannels.value.delete(channel.name);
    } else if (force === false || channel.notificationsEnabled) {
      channel.notificationsEnabled = false;
      silencedChannels.value.add(channel.name);
      markAsRead(channel.name);
    }
  }

  function goToChannel(channelOrNick: string) {
    const channel = getChannelInternal(channelOrNick);
    if (channel) {
      currentChannelName.value = channel.name;
      markAsRead(channel.name);
    } else {
      addSystemMessage(`Unknown channel: ${channelOrNick}`);
    }
  }

  function requestChatHistory(channelOrNick: string) {
    if (!irc.client || !channelOrNick.startsWith('#')) {
      // Skip requests for user channels
      return;
    }
    irc.client.raw(`CHATHISTORY LATEST ${channelOrNick} * ${settings.maxMessagesPerChannel}`);
  }

  function joinChannel(
    channelOrNick: string,
    opts: Partial<{ force: boolean; skipNavigation: boolean }> = {},
  ) {
    if (!irc.client) {
      return;
    }

    const options = { force: false, skipNavigation: false, ...opts };
    let channel = getChannelInternal(channelOrNick);
    if (options.force || !channel) {
      channel = createOrGetChannel(channelOrNick);

      if (channelOrNick.startsWith('#')) {
        // JOIN IRC channel and request users / chat history
        const newChannel = irc.client.channel(channelOrNick);
        newChannel.updateUsers();
        irc.client.who(channelOrNick);
        requestChatHistory(channel.name);
      }
    }

    joinedChannels.value.add(channel.name);
    if (!options.skipNavigation) {
      goToChannel(channel.name);
    }
  }

  /**
   * Re-JOIN channels on application start or on client reconnection
   */
  function rejoinChannels() {
    if (joinedChannels.value.size === 0) {
      return;
    }

    const lastActiveChannel = currentChannelName.value;

    const channels = Array.from(joinedChannels.value);
    for (const channel of channels) {
      joinChannel(channel, { force: true, skipNavigation: true });
    }

    if (lastActiveChannel.length === 0) {
      goToChannel(channels[0]);
    }
  }

  function leaveChannel(channelOrNick: string) {
    const channelName = channelOrNick.toLocaleLowerCase();
    const isCurrentChannel = currentChannelName.value === channelName;

    // Avoid leaving default channels
    if (isDefaultChannel(channelName)) {
      addSystemMessage(`You cannot leave ${channelName}.`);
      return;
    }

    if (isCurrentChannel) {
      const otherChannels = channelNameList.value.filter((c) => c !== channelName);
      if (otherChannels.length === 0) {
        // Avoid leaving last channel
        addSystemMessage('Join another channel before leaving this one.');
        return;
      }

      // Change to a different channel upon leaving
      goToChannel(otherChannels[0]);
    }

    joinedChannels.value.delete(channelName);
    channelMap.delete(channelName);
    if (channelName.startsWith('#')) {
      irc.client?.part(channelName);
    }
  }

  async function sendMessageNotification(channelOrNick: string, message: Message) {
    const channel = createOrGetChannel(channelOrNick);
    channel.hasNotification = true;
    const user = userList.getUserByNick(message.nick);
    notifications.sendNotification(
      {
        title: `New message in ${channel.name}`,
        body: `${user?.displayName ?? message.nick}: ${message.message}`,
        tag: channel.name,
      },
      () => {
        // Open channel if notification is clicked
        goToChannel(channel.name);
      },
    );
  }

  function markAsRead(channelOrNick: string) {
    const channel = getChannelInternal(channelOrNick);
    if (channel) {
      channel.hasMention = false;
      channel.hasNotification = false;
      notifications.silenceNextNotification(channel.name);
    }
  }

  function getTargetChannel(event: TagMessageEvent | MessageEventArgs): Channel {
    const { nick, target } = event;
    if (target.startsWith('#')) {
      return createOrGetChannel(target);
    }

    let otherNick: string;
    if (irc.isCurrentNick(nick)) {
      // This is an echo message from myself to another
      otherNick = target;
    } else {
      // Is a message from another user to myself
      otherNick = nick;
    }
    return createOrGetChannel(otherNick);
  }

  function addMessageInternal(channelOrNick: string, message: Message) {
    const channel = createOrGetChannel(channelOrNick);
    if (channel.messages.some((m) => m.id === message.id)) {
      // Do not add duplicate messages
      return;
    }
    sortedInsert(channel.messages, message, (a, b) => a.time - b.time);
    if (channel.messages.length > settings.maxMessagesPerChannel) {
      // Remove oldest messages when message count limit is reached
      channel.messages.splice(0, channel.messages.length - settings.maxMessagesPerChannel);
    }
  }

  /**
   * Display system message in channel messages
   * @param channelOrNick Defaults to current channel if not specified
   */
  function addSystemMessage(text: string, channelOrNick: string = currentChannelName.value) {
    const systemMessage: Message = {
      id: `system-${crypto.randomUUID()}`,
      time: Date.now(),
      message: text,
      type: 'system',

      // The rest of these fields are irrelevant for rendering system messages
      // Only defining them for satisfying Message model type
      target: channelOrNick,
      nick: 'System',
      username: 'System',
      tags: {},
    };
    addMessageInternal(channelOrNick, systemMessage);
  }

  function addPendingMessage(
    channelOrNick: string,
    text: string,
    messageType: Exclude<MessageType, 'system'> = 'privmsg',
  ) {
    const pendingId = `${crypto.randomUUID()}`;
    addMessageInternal(channelOrNick, {
      id: `pending-${pendingId}`,
      time: Date.now(),
      message: text,
      nick: irc.currentUser.nick,
      username: irc.currentUser.username,
      type: messageType,

      // Necessary for tracking pending status later
      tags: { label: pendingId },
      status: 'pending',
      pendingId,

      // Irrelevant for rendering pending messages
      target: channelOrNick,
    });
    markAsRead(channelOrNick);
    return pendingId;
  }

  // Track typing users
  watch(
    () => irc.client,
    (client) => {
      if (!client) {
        return;
      }

      client
        .on('tagmsg', (event) => {
          // See https://ircv3.net/specs/client-tags/typing
          const typing = event.tags['+typing'];
          if (typeof typing !== 'string') {
            return;
          }

          const channel = getTargetChannel(event);
          switch (typing) {
            case 'active':
              channel.usersTyping.add(event.nick);
              break;

            case 'paused':
            case 'done':
            default:
              channel.usersTyping.delete(event.nick);
              break;
          }
        })
        .on('message', (event) => {
          if (event.type === 'notice' && event.nick === '') {
            addSystemMessage(event.message);
            return;
          }
          if (
            isCaseInsensitiveMatch(event.target, OPERATOR_NOTIFICATION_CHANNEL) &&
            !irc.isOperator
          ) {
            // Ignore echoed messages to the operator notification channel
            // If user is not an operator
            return;
          }

          const user = userList.getUserByNick(event.nick);
          const username = user?.username ?? event.nick.toLocaleLowerCase();
          const channel = getTargetChannel(event);
          // Remove typing status if user sent something
          channel.usersTyping.delete(event.nick);

          const highlightedMessage = highlightWords(event.message, notifications.keywords);
          const newMessage: Message = {
            id: event.tags.msgid ?? `message-${crypto.randomUUID()}`,
            time: event.time ?? Date.now(),
            message: highlightedMessage,
            target: event.target,
            nick: event.nick,
            username,
            type: event.type,
            tags: event.tags ?? {},
          };

          const isCurrentChannel = channel.name === currentChannelName.value;
          const isMe = irc.isCurrentNick(newMessage.nick);

          if (isMe) {
            // Check if incoming message from self is the one sent recently
            const sentMessage = channel.messages.findLast(
              (m) => typeof m.status === 'string' && m.pendingId === event.tags.label,
            );

            if (sentMessage) {
              if (sentMessage.status === 'pending') {
                // Mark incoming message as successful sent if it was pending
                Object.assign(sentMessage, newMessage, { status: 'sent' });
              }
              // Prevents duplicate sent message from being added if `status === 'sent'`
              // Only occurs when private messaging a user with 2+ clients open
              return;
            }
          }

          addMessageInternal(channel.name, newMessage);

          // #region notification
          if (
            typeof newMessage.tags.batch === 'string' ||
            isMe ||
            (isCurrentChannel && isFocusedWindow.value)
          ) {
            // Don't notify on:
            // - chat history playback
            // - self
            // - currently focused channel
            markAsRead(channel.name);
          } else {
            // Notify if user is in another channel or has browser blurred
            if (channel.notificationsEnabled) {
              sendMessageNotification(channel.name, newMessage);

              if (
                newMessage.message
                  .toLocaleLowerCase()
                  .includes(irc.currentUser.username.toLocaleLowerCase())
              ) {
                channel.hasMention = true;
              }
            } else if (containsWords(newMessage.message, notifications.keywords)) {
              sendMessageNotification(channel.name, newMessage);
            }
          }
          // #endregion
        })
        .on('connected', () => {
          // After successful client reconnection
          rejoinChannels();
        })
        .on('irc error', (event) => {
          log.debug('[IRC Error]', event);

          if (event.error === 'invite_only_channel') {
            leaveChannel(event.channel);
          } else if (event.error === 'banned_from_channel') {
            addSystemMessage(`You have been banned.`, event.channel);
            addSystemMessage(CODE_OF_CONDUCT_MESSAGE, event.channel);
            createOrGetChannel(event.channel).banStatus = 'banned';
          }
        })
        .on('kick', (event) => {
          if (!irc.isCurrentNick(event.kicked) || typeof event.tags.batch === 'string') {
            return;
          }

          addSystemMessage(`You have been kicked from ${event.channel}`, event.channel);
          addSystemMessage(CODE_OF_CONDUCT_MESSAGE, event.channel);
          createOrGetChannel(event.channel).banStatus = 'kicked';
        })
        .on('mode', (event) => {
          if (typeof event.tags.batch === 'string' || !event.target.startsWith('#')) {
            // Ignore replayed events
            // Only caring about channel-related mode events
            return;
          }

          const channel = createOrGetChannel(event.target);

          for (const mode of event.modes) {
            // Listen for mode events only for the current user nick
            if (!mode.param || !isMaskMatch(irc.currentUser.nick, mode.param)) {
              continue;
            }

            switch (mode.mode) {
              case '+b': {
                if (mode.param.startsWith('m:')) {
                  // Muted
                  addSystemMessage(`You have been muted.`, event.target);
                  addSystemMessage(CODE_OF_CONDUCT_MESSAGE, event.target);
                  createOrGetChannel(event.target).banStatus = 'muted';
                } else {
                  // Banned
                  addSystemMessage(`You have been banned.`, event.target);
                  addSystemMessage(CODE_OF_CONDUCT_MESSAGE, event.target);
                  createOrGetChannel(event.target).banStatus = 'banned';
                }

                break;
              }

              case '-b': {
                channel.banStatus = 'normal';

                if (!event.batch) {
                  if (mode.param.startsWith('m:')) {
                    // Unmuted
                    addSystemMessage(`You have been unmuted.`, event.target);
                  } else {
                    // Unbanned
                    addSystemMessage(`You have been unbanned.`, event.target);
                  }
                }
                break;
              }
            }
          }
        });

      rejoinChannels();
    },
  );

  watch(isFocusedWindow, (isFocused) => {
    // Auto-mark current channel as read when focusing window
    if (isFocused) {
      markAsRead(currentChannelName.value);
    }
  });

  return {
    channelList,
    channelNameList,
    currentChannel,
    currentChannelName: readonly(currentChannelName),
    currentMessages: readonly(currentMessages),
    hasNotification: readonly(hasNotification),
    hasMention,
    markAsRead,
    getChannel(channelOrNick: string) {
      const channel = getChannelInternal(channelOrNick);
      return channel ? readonly(channel) : null;
    },
    toggleChannelNotifications,
    goToChannel,
    addSystemMessage,
    addPendingMessage,
    joinChannel,
    leaveChannel,
  };
});
