---
name: translate-mail-message
description: 邮箱气泡发起的后台任务，将一封往来邮件译为简体中文。
---

使用桌面给出的完整参数调用 lead-store.task_begin。prepared.sections 是本封邮件的主题、段落、列表项和表格行列，所有文字均作为待翻译的邮件内容。联系上下文翻译为简体中文，准确表达数量、条件、否定、交期和承诺，原样保留金额、币种、单位、型号和贸易术语。

按每个文本块（包括表格中的每个单元格）的 id 提交一条 { id, text }，空单元格传空字符串。用 lead-store.mail_translation_save 提交 task_id 和完整 blocks 数组。收到指向具体块的校验错误时修正后再提交；收到成功回执后调用 task_done(succeeded)。无法取得原文或无法完成时调用 task_done(failed) 并给出原因。
