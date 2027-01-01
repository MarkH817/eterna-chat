<template>
  <AppModal :title="title" :model-value="report.isModalVisible">
    <BForm @submit.prevent="onSubmit">
      <dl>
        <dt>User</dt>
        <dd>{{ report.currentTarget?.targetUser.displayName ?? '' }}</dd>

        <template v-if="report.currentTarget?.targetMessage">
          <dt>Message</dt>
          <dd>{{ report.currentTarget.targetMessage.message }}</dd>
        </template>
      </dl>

      <BFormFloatingLabel label="Additional Comments" :label-for="commentId">
        <BFormTextarea :id="commentId" v-model="commentBuffer" />
      </BFormFloatingLabel>
    </BForm>

    <template v-slot:footer>
      <BButton type="button" variant="secondary" @click="onSubmit">Submit Report</BButton>
      <BButton type="button" variant="outline-secondary" @click="onCancel">Cancel</BButton>
    </template>
  </AppModal>
</template>

<script setup lang="ts">
  import { BButton, BForm, BFormFloatingLabel, BFormTextarea } from 'bootstrap-vue-next';
  import { computed, ref, useId } from 'vue';
  import AppModal from '#components/ui/AppModal.vue';
  import { useReportStore } from '#stores';

  const report = useReportStore();
  const title = computed(() =>
    report.currentTarget ? `Reporting ${report.currentTarget.targetUser.displayName}` : '',
  );
  const commentId = useId();
  const commentBuffer = ref('');

  function onSubmit() {
    report.submitReport(commentBuffer.value.trim());
    commentBuffer.value = '';
  }
  function onCancel() {
    report.closeModal();
    commentBuffer.value = '';
  }
</script>
