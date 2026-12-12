# document-reader

FTCS 的本地只读文档 MCP，服务于自由聊天、产品画像和建站。与 [read-document](../../skills/read-document/SKILL.md) 一起使用。PDF 由内置 DocuText 解析，Office 文件使用桌面配置的 OfficeCLI。无需单独安装 Python 或 Microsoft Office。

## 调用约定

三个工具都需要 `file_path`，传工作区相对路径或用户所选附件的绝对路径。不要自行传会话或授权参数。`next_cursor` 非空时，保留原请求参数，用 `cursor` 续读。文件变更后需从头发起查询。

| 工具 | 参数示例 | 结果 |
| --- | --- | --- |
| `document_info` | `{"file_path":"data/library/files/报价.xlsx"}` | 定位单位、总数、大纲或工作表列表 |
| `document_search` | `{"file_path":"data/library/files/画册.pdf","query":"SF-3"}` | 字面搜索命中的上下文、位置和不可读范围 |
| `document_read` | `{"file_path":"data/library/files/报价.xlsx","sheet":"户外地板","range":"B2:F18"}` | 指定范围的内容，Excel 保留单元格坐标 |

`start` 和 `end` 为从 1 起算的闭区间。PDF 按文件页、PowerPoint 按幻灯片、Word 按正文块、Excel 按行。Excel 使用 `range` 时需指定 `sheet`，不再传行号区间。`coverage` 中 Excel 按有值或有公式的单元格计数。`issue` 标明无文字页等限制。仅提取文字和可读表格，图片、图表、页眉页脚等可能遗漏。

## 运行边界

OpenCode 插件在调用前向桌面申请一次性凭据。MCP 读取前和返回前，桌面均复核会话、任务、真实路径和文件版本。凭据仅限该工具和文件，独立于业务写入通道。通过标准输入输出直接启动服务不能绕过授权。

原件上限 100 MiB。PDF 通过工作线程解析选定页。OfficeCLI 对系统临时目录中的独立副本执行固定的 `get --depth 3 --json`，完成后移除副本。单次结构输出上限 48 MiB。按范围筛选发生在取得 Office 结构之后，超限需拆分文件。每次调用最多 75 秒，同时最多读取两份文档。仅缓存进程内数据，临时附件按会话区分。

## 开发与测试

在本包执行 `npm ci`、`npm run typecheck` 和 `npm test`。测试需要可监听本地回环端口的 Node 24。设置 `FTCS_OFFICECLI_PATH` 为 OfficeCLI 1.0.144 可执行文件的完整路径，即可额外运行自动生成 Word、Excel、PowerPoint 样本的联测。

`npm run build` 生成独立的 `dist/mcp.js`。更新工作区模板版本并重启 FTCS 后生效。
