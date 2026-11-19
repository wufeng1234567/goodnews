import { reactive } from 'vue'

export type DialogTone = 'default' | 'danger'
export type DialogMode = 'confirm' | 'alert'

export type DialogOptions = {
  title: string
  description?: string
  confirmText?: string
  cancelText?: string
  tone?: DialogTone
  mode?: DialogMode
}

type DialogState = {
  open: boolean
  options: DialogOptions | null
  resolve: ((value: boolean) => void) | null
}

/** 全局单例弹窗状态，由 AppDialog 渲染。 */
export const dialogState = reactive<DialogState>({
  open: false,
  options: null,
  resolve: null
})

function open(options: DialogOptions): Promise<boolean> {
  if (dialogState.open) settleDialog(false)

  dialogState.options = options
  dialogState.open = true
  return new Promise((resolve) => {
    dialogState.resolve = resolve
  })
}

/** 确认弹窗：确认返回 true，取消或按 Esc 返回 false。 */
export function confirmAction(options: Omit<DialogOptions, 'mode'>): Promise<boolean> {
  return open({ ...options, mode: 'confirm' })
}

/** 提示弹窗：只有一个关闭按钮，关闭后 resolve。 */
export async function alertAction(options: Omit<DialogOptions, 'mode'>): Promise<void> {
  await open({ ...options, mode: 'alert' })
}

export function settleDialog(value: boolean): void {
  dialogState.resolve?.(value)
  dialogState.resolve = null
  dialogState.open = false
  dialogState.options = null
}