<script setup lang="ts">
import { reactive } from 'vue'
import type { PlatformAutoAuthInput } from '@/api/global-hot'

const props = defineProps<{
  hasAutoAuth?: boolean
  autoEmailMasked?: string | null
  hasAutoPin?: boolean
  busy: boolean
  disabled: boolean
}>()

const emit = defineEmits<{
  (event: 'save', input: PlatformAutoAuthInput): void
  (event: 'clear'): void
}>()

const form = reactive({
  email: '',
  usernameHandle: '',
  password: '',
  pin: ''
})

function submit() {
  const payload: PlatformAutoAuthInput = {}
  if (form.email.trim()) payload.email = form.email.trim()
  if (form.usernameHandle.trim()) payload.usernameHandle = form.usernameHandle.trim()
  if (form.password.trim()) payload.password = form.password.trim()
  if (form.pin.trim()) payload.pin = form.pin.trim()

  emit('save', payload)
  form.password = ''
  form.pin = ''
}
</script>

<template>
  <details class="x-auto">
    <summary>
      自动登录凭据（可选 · AES 加密存本机）
      <span v-if="props.hasAutoAuth" class="x-auto__tag">
        已存 {{ props.autoEmailMasked ?? '账号' }}{{ props.hasAutoPin ? ' · 含PIN' : '' }}
      </span>
    </summary>

    <div class="x-auto__form">
      <label>
        <span>登录邮箱</span>
        <input
          v-model="form.email"
          type="email"
          autocomplete="off"
          :placeholder="props.autoEmailMasked ?? '留空不修改'"
        />
      </label>

      <label>
        <span>@用户名（异常核验备用）</span>
        <input v-model="form.usernameHandle" autocomplete="off" placeholder="如 @handle，留空不修改" />
      </label>

      <label>
        <span>登录密码</span>
        <input
          v-model="form.password"
          type="password"
          autocomplete="off"
          :placeholder="props.hasAutoAuth ? '已保存，留空不修改' : '输入密码'"
        />
      </label>

      <label>
        <span>6 位通行密钥 PIN（可选）</span>
        <input
          v-model="form.pin"
          type="password"
          inputmode="numeric"
          maxlength="6"
          autocomplete="off"
          :placeholder="props.hasAutoPin ? '已保存 PIN，留空不修改' : '6 位数字'"
        />
      </label>

      <div class="x-auto__actions">
        <button
          type="button"
          class="x-auto__btn"
          :disabled="props.busy || props.disabled"
          @click="submit"
        >
          {{ props.busy ? '保存中…' : '保存自动凭据' }}
        </button>
        <button
          v-if="props.hasAutoAuth"
          type="button"
          class="x-auto__btn"
          :disabled="props.busy || props.disabled"
          @click="emit('clear')"
        >
          清除自动凭据
        </button>
      </div>
    </div>
  </details>
</template>

<style scoped>
.x-auto {
  margin-top: 10px;
}

.x-auto summary {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  color: var(--os-text-3);
  font-size: 12px;
  user-select: none;
}

.x-auto summary:hover {
  color: var(--os-text-2);
}

.x-auto__tag {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--gn-accent-soft);
  color: var(--os-primary);
  font-size: 11px;
}

.x-auto__form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}

.x-auto__form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--os-text-3);
}

.x-auto__form input {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: var(--gn-card);
  color: var(--os-text);
  font-size: 13px;
  outline: none;
}

.x-auto__actions {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.x-auto__btn {
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-2);
  padding: 6px 12px;
  font-size: 12px;
}

.x-auto__btn:disabled {
  opacity: 0.55;
}

@media (max-width: 640px) {
  .x-auto__form {
    grid-template-columns: 1fr;
  }
}
</style>
