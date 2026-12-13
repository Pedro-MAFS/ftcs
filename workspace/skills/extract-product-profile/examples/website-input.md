# 示例：网站输入

## 用户请求

> 请从网站 https://example-valves.com 提取我们的产品画像。

## 执行摘要

1. 调用 `task_begin`，使用桌面分配的产品 ID 和官网地址
2. `new_page("https://example-valves.com")`
3. `take_snapshot` → 提取公司名「Example Valves Co.」、简介
4. `evaluate_script` → 发现 /products、/about-us、/contact
5. 依次打开 /products、/about-us，合并产品列表与认证信息
6. 保存公司、产品和应用场景，默认阈值下 `product_save` 返回 55 分和 `draft`
7. 先调用 `task_done`，再追问目标买家类型与目标市场
8. 用户回复后使用原产品 ID 启动修改任务，补齐这两项，`product_save` 返回 90 分和 `ready`，调用 `task_done`

## 提交给 product_save 的 source_inputs

```json
[
  {
    "type": "website",
    "url": "https://example-valves.com"
  }
]
```
