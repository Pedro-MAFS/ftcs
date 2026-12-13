# document-reader

FTCS 的本地只读文档 MCP，服务于自由聊天、产品画像和建站。与 [read-document](../../skills/read-document/SKILL.md) 一起使用。PDF 由 DocuText 提取文字，PDFium 渲染页面。Tesseract 的简体中文、英文模型与两个 WASM 引擎一起打入 `dist/mcp.js`。运行时不下载语言包，无需安装 Python 或 Microsoft Office。

## 调用约定

四个工具都需要 `file_path`，传工作区相对路径或用户所选附件的绝对路径。不要自行传会话或授权参数。

`next_cursor` 非空时，用同一工具传原 `file_path` 和 `cursor` 即可。续读自动恢复工作表、范围、搜索词和上次中断的位置，包括 Excel 同一行剩余的单元格。重复提供的条件必须与首次查询一致。文件变更、切换会话或 MCP 重启后，请用原查询条件从头读取。

| 工具 | 参数示例 | 结果 |
| --- | --- | --- |
| `document_info` | `{"file_path":"data/library/files/报价.xlsx"}` | 定位单位、总数、大纲或工作表列表 |
| `document_search` | `{"file_path":"data/library/files/画册.pdf","query":"SF-3"}` | 字面搜索命中的上下文、位置和不可读范围 |
| `document_read` | `{"file_path":"data/library/files/报价.xlsx","sheet":"户外地板","range":"B2:F18"}` | 指定范围的内容，Excel 保留单元格坐标 |
| `document_render` | `{"file_path":"data/library/files/画册.pdf","page":3,"mode":"both"}` | 页码、尺寸、PNG 图片及本地 OCR 结果。图片作为 MCP 的 image 内容块返回 |
| `document_render` | `{"file_path":"data/library/files/报价.xlsx","sheet":"报价","range":"A1:F18"}` | 工作表的局部截图及选区信息 |

`start` 和 `end` 为从 1 起算的闭区间。PDF 按文件页、PowerPoint 按幻灯片、Word 按正文块、Excel 按行。Excel 使用 `range` 时需指定 `sheet`，不再传行号区间。`coverage` 中 Excel 按有值或有公式的单元格计数。`issue` 标明无文字页等限制。文字搜索不会遍历图片或自动 OCR。遇到无文字页时可以直接用 `document_render`，无需先做文字提取。

## 页面、图片和 OCR

- `document_info.render` 返回当前模型的图片输入能力、本机 OCR 能力及渲染单位。桌面按当前模型的输入类型设置 `FTCS_DOCUMENT_VISION`。工具参数不能开启模型图片能力。
- PDF、Word、PPT 每次一页，`page` 从 1 起算，默认 1。Word 渲染使用模拟分页，正文块序号不能作为页码。Excel 必须指定 `sheet` 和 `range`，每次最多 60 行、20 列。
- `mode` 可取 `image`（默认）、`ocr`、`both`。纯文本模型始终只返回识别结果。OCR 支持 `language` 为 `chi_sim+eng`（默认）、`chi_sim` 或 `eng`。`ocr.text` 最多 12000 个字符，溢出时 `truncated` 为真。`ocr.confidence` 为引擎的平均置信度，不能保证单个参数准确。
- `size` 可取 `thumbnail`（最长边 480 像素）或 `normal`（默认最长边 1600，启用 OCR 为 2100）。`crop` 为左上角起算的百分比区域，如 `{"x":0,"y":50,"width":100,"height":50}` 只看下半页。PDF 在选区内重新渲染，Office 从截图裁取。返回的 PNG 不超过 5 MiB。
- Office 文字使用 FTCS 配置的 OfficeCLI。页面截图使用 OfficeCLI 的 HTML 渲染路径，需要受支持的本地浏览器（Chrome 或 Edge）。字体、嵌图、分页和复杂图表可能与原应用不同，含外链媒体的文档需先嵌入图片。
- 仅支持 PDF、DOCX、XLSX、PPTX。旧版 `.doc`、`.xls`、`.ppt` 会被拒绝，并提示用户在 Office 或 WPS 中分别另存为 `.docx`、`.xlsx`、`.pptx` 后重新选择。原件不变。

## 运行边界

OpenCode 插件在调用前向桌面申请一次性凭据。MCP 读取前和返回前，桌面均复核会话、任务、真实路径和文件版本。凭据仅限该工具和文件，独立于业务写入通道。通过标准输入输出直接启动服务不能绕过授权。

同一 MCP 进程的四个文档工具共用两个执行名额。通过桌面授权的请求按入队顺序等待，轮到时才打开原件。每次调用最多 75 秒，包含排队时间。等待期间取消或超时的请求立即退出队列。正在执行的请求结束后，即使读取失败，也会让下一个请求继续。

原件上限 100 MiB。PDF 通过工作线程解析选定页。OfficeCLI 对系统临时目录中的独立副本执行固定的 `get --depth 3 --json` 或 `view screenshot --render html`，完成后移除副本。单次结构输出上限 48 MiB。按范围筛选发生在取得 Office 结构之后，超限需拆分文件。仅缓存进程内数据，临时附件按会话区分。

## Office 读取排查

读取和截图时，仅给 OfficeCLI 子进程设置 `OFFICECLI_NO_AUTO_RESIDENT=1`，使用 [OfficeCLI 单次执行模式](https://github.com/iOfficeAI/OfficeCLI/blob/v1.0.144/SKILL.md)，避免常驻进程持有一次性副本。

Office 工具失败时，MCP 在工具错误末尾和标准错误流中输出同一行诊断。点击「复制会话」，搜索 `[FTCS Office]`，只分享匹配的行即可。诊断行不包含文件路径、正文、凭据或命令原始输出。完整会话仍可能包含业务资料。

- `stage` 标识失败环节，例如 `original` 读取原件、`cli_check` 检查程序、`temp_create` 创建临时目录、`temp_write` 写入副本、`cli_get` 读取结构、`cli_screenshot` 截图、`parse` 解析结构、`temp_cleanup` 清理副本。
- `code`、`errno` 和 `syscall` 记录系统错误，`exit` 记录子进程退出码，`reason` 是根据已知错误文本推测的原因。若处理失败后清理也失败，`cleanup` 会单独记录清理错误。
- `elapsed_ms` 是本次请求的总耗时，包含排队时间。

## 开发与测试

在本包执行 `npm ci`、`npm run typecheck` 和 `npm test`。测试需要可监听本地回环端口的 Node 24。设置 `FTCS_OFFICECLI_PATH` 为 OfficeCLI 1.0.144 可执行文件的完整路径，即可额外运行自动生成 Word、Excel、PowerPoint 样本的联测。再设置 `FTCS_TEST_OFFICE_RENDER=1` 验证截图。

`npm run build` 生成独立的 `dist/mcp.js`。更新工作区模板版本并重启 FTCS 后生效。
