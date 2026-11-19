/**
 * 所有面向用户的提示词共用同一段语言规则。
 * 目的：提示词正文保持全英文，但回答语言跟随用户最新一条提问。
 * 该段落必须保持纯英文，由 tests/prompts.test.ts 校验。
 */
export const LANGUAGE_RULE = `## LANGUAGE RULE (highest priority)
- All instructions above are written in English and your internal reasoning stays in English.
- Detect the language of the user's latest message and answer in that same language.
- A Chinese question gets a Chinese answer. An English question gets an English answer.
- If the message mixes languages, follow the dominant language of the question.
- For extraction or structured-output tasks, keep extracted values such as names, quotations and claims in their source language instead of translating them, and keep JSON keys as the fixed English identifiers defined above.
- This rule overrides every other language instruction in this prompt.`