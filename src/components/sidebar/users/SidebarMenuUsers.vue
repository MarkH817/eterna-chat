<template>
  <header>
    <h4>Online ({{ connectedUsers.length }})</h4>
  </header>

  <ul class="list-unstyled">
    <li v-for="user in connectedUsers" :key="user.nick">
      <UsernameDisplay :nick="user.nick" />
    </li>
  </ul>
</template>
<script setup lang="ts">
  import { computed } from 'vue';
  import UsernameDisplay from '#components/user/UsernameDisplay.vue';
  import { ANONYMOUS_USER } from '#constants';
  import { useUserListStore } from '#stores';

  const userList = useUserListStore();
  const connectedUsers = computed(() =>
    userList.users
      .filter((user) => user.status !== 'offline' && user.uid !== ANONYMOUS_USER.uid)
      .sort((a, b) => a.username.localeCompare(b.username)),
  );
</script>
