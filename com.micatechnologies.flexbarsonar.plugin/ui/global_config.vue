<template>
  <v-container>
    <v-card prepend-icon="mdi-headphones" :title="$t('Config.Title')">
      <v-card-text>
        <v-row>
          <v-col cols="12">
            <v-text-field v-model.number="modelValue.config.pollMs" type="number" min="500"
              :label="$t('Config.PollMs')" outlined hide-details></v-text-field>
          </v-col>
          <v-col cols="12">
            <v-select v-model="modelValue.config.streamerTarget" :items="targets" item-title="title"
              item-value="value" :label="$t('Config.StreamerTarget')" outlined hide-details></v-select>
          </v-col>
        </v-row>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn variant="text" icon @click="saveConfig">
          <v-icon>mdi-check-circle-outline</v-icon>
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-container>
</template>

<script>
export default {
  props: {
    modelValue: {
      type: Object,
      required: true,
    },
  },
  computed: {
    targets() {
      return [
        { title: this.$t('Config.Monitoring'), value: 'monitoring' },
        { title: this.$t('Config.Streaming'), value: 'streaming' },
      ]
    },
  },
  created() {
    const c = this.modelValue.config
    if (!c.pollMs) c.pollMs = 1000
    if (!c.streamerTarget) c.streamerTarget = 'monitoring'
  },
  methods: {
    saveConfig() {
      const c = this.modelValue.config
      c.pollMs = Math.max(500, Number(c.pollMs) || 1000)
      this.$fd.setConfig(c)
      this.$fd.showSnackbarMessage('success', this.$t('Config.Saved'))
    },
  },
};
</script>

<style scoped></style>
