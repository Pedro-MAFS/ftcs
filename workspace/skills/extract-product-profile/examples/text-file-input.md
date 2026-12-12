# 示例：普通文本文件输入

## 用户请求

> 根据这个文件建立产品画像：D:\docs\valve-product-intro.md

## 执行摘要

1. 确认用户已将文件放入资料库并选中
2. 调用 `task_begin` 获取产品 ID 和原件清单
3. `file_classify` → supported
4. Read 桌面准备的 `data/products/prod_20260712_002/inputs/valve-product-intro.md`
5. 从 Markdown 提取公司与产品信息
6. `product_save` → readiness 55，status: draft
7. 先调用 `task_done`，再追问目标市场（regions）与买家类型

## 图片（US-I-12）

用户提交 `样品图.jpg`（可单独或与其它资料混用）：

1. `file_classify` → **image**
2. Read **多模态**读取图片，提取产品名、规格、卖点
3. 合并进同一份画像；`source_inputs` 记录原图 path

某张 Read 失败 → **跳过该张**，继续其它资料。

## PDF 与 Office

用户在资料库选择 `产品目录.pdf` 和 `报价表.xlsx` 生成画像。使用 `task_begin` 返回的原件路径，通过 `document-reader` 查画册中的型号，再核对 Excel 表头、报价和 MOQ。把对应的页码、工作表与单元格写在各自的 `source_inputs.note`。无法读取的页面或文件在摘要中说明。

## 仍跳过的 special 文件

用户提交 `legacy.doc`（同时还有官网或 txt）：

1. `file_classify` → special
2. **跳过该文件**，继续用官网 / 文本 / PDF / 图片生成
3. 摘要里可说明老格式暂不抽取

若**只有** special 文件、没有其它可生成资料，再提示用户补充 txt、文字型 PDF 或官网。
