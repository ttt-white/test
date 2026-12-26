// Also normalize failures saved by earlier workbench versions, without
// rewriting the user's original report or local history.
export function explainFailure(message: string) {
  const limit = message.match(/planning cycle limit \((\d+)\)/i)
  if (limit)
    return (
      '当前操作已达到 ' +
      limit[1] +
      ' 轮重新规划上限，已停止以避免反复操作。请查看回放，把这一步拆成单个动作，或用脚本指定目标控件。'
    )
  if (/Invalid parameters for action KeyboardPress/i.test(message))
    return '模型返回的按键指令缺少有效键名，请明确写出按键，或使用脚本操作。'
  return message
}
