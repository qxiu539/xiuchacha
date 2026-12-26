# 修查查 V3.0 · 架构与设计说明

## 版本演进

V3.0 在 V2.0 的石膏纸账本风前端与确定性核价/折旧核心之上，完成后端风控与安全加固、前端原生 ES Modules 模块化拆分、Docker 容器化部署与实测闭环升级。确定性核价与直线折旧核心逻辑保持不变，AI 仅承担图片结构化提取与可选话术改写，不得生成或覆盖价格与结论。

| 维度 | V2.0 | V3.0 |
| --- | --- | --- |
| 前端代码组织 | 单文件 `frontend/app.js` | 零构建原生 ES Modules（9 个模块），移除旧 `frontend/app.js` |
| 风控与匹配 | 别名匹配、括号备注剥离、组合项识别 | 增加优惠括号防误判、`price_id` 换名重复收费检出、铜管单位专属提示、扩充配件型号检查 |
| 地区参考价 | 单一基准参考价 | 可选城市档位系数（`tier1 1.15×` / `new_tier1 1.0×` / `other 0.90×`），明示非独立实采价 |
| OCR 与图像预处理 | 基础格式/像素校验 | `quantity=None` 不误降置信度；EXIF 自动纠偏与 `>OCR_MAX_EDGE`（默认 1600px）送检缩放 |
| AI 状态与对话安全 | 仅返回是否有 Key | `GET /api/ai/status` 脱敏探测；`/api/chat` 已核验数字白名单与 6 类高频说辞离线库 |
| 数据库与会话 | v1 迁移、单机共享记录 | SQLite v2 迁移；`X-Client-Token` 匿名会话隔离；内存滑动窗口限流 |
| 反馈与对比 | 仅 `POST /api/feedback` | 新增 `GET /api/feedback` 统计查询闭环；同设备双报价单横向对比 |
| 部署形态 | 本机 venv / `.cmd` / `run.sh` | 新增 `Dockerfile`、`.dockerignore`、`docker-compose.yml` 与 `/api/health` 健康检查 |

## 实现路径

### 后端（FastAPI）

- **`POST /api/quote/parse`**：接受 multipart 图像或内置样例标识。`upload_utils.py` 检查 PNG / JPEG / WebP（默认上限 10 MB、2000 万像素），在送检在线多模态 OCR 前自动执行 EXIF 方向纠偏与最长边缩放（`OCR_MAX_EDGE`，默认 1600px）。`ocr.py` 解析并校验结构化 JSON，`quantity=None` 不再误降置信度，低置信度或模糊项保持 `amount=None` 交由人工确认。
- **`GET /api/ai/status`**：返回脱敏后的 AI 配置状态（provider、model、是否已配置 Key 等，不泄露密钥）；支持 `?probe=true` 执行轻量连通性探测。
- **`POST /api/assess`**：接受 `item`、`quote_items`、`total_amount`、`city_tier`、`demo`、`save_record`、`record_id`。`engine.py` 先匹配别名并按城市档位系数（`tier1 1.15×` / `new_tier1 1.0×` / `other 0.90×`）计算估算参考区间（注明非独立实采价）；优惠括号项与普通收费项区分处理防止误判；`risk.py` 基于 `price_id` 检出换名重复收费、提供铜管单位专属提示并扩充配件型号核验。缺金额、低置信度未确认、总额/单价差异超过 0.01 元或缺少购入资料时触发 `WAIT` 且不落库。
- **折旧与决策（保持确定性核心不变）**：残值 = 原价 × `max(0.1, 1 - 使用年数 / 寿命)`。报价达到残值 60% 触发 `R1`，余寿不足两年且占比大于 30% 触发 `R2`，余寿至少两年且占比不超过 30% 触发 `R3`，其余触发 `R4`。议价目标不高于现价。
- **`POST /api/simulate`**：复用同一决策函数试算修换净支出、年均成本与平衡年限，不写入报价记录。
- **`POST /api/chat`**：接入 6 类高频说辞离线库与三语气模板；在线改写时执行已核验数字白名单校验与禁用词检查，防止模型编造金额或改变结论。
- **`POST /api/feedback` / `GET /api/feedback`**：写入并统计查询用户实测反馈，形成反馈闭环，不自动回填基准价。
- **安全与限流**：`services.py` 提供线程安全的内存滑动窗口限流（受 `RATE_LIMIT_ENABLED`、`RATE_LIMIT_OCR_PER_MIN`、`RATE_LIMIT_CHAT_PER_MIN` 控制；`pytest` 环境下若未显式开启则自动跳过）以及 `X-Client-Token` 请求头校验与匿名会话隔离。`main.py` 保留 `TrustedHostMiddleware`（`ALLOW_LAN_ACCESS` / `ALLOWED_HOSTS`）与同源校验中间件。
- **其他接口**：`GET /api/health`、`GET /api/presets`、`GET /api/references`、`GET /api/records`、`GET /api/records/{id}`、`DELETE /api/records/{id}`，以及 `/standard`、`/senior`、`/` 页面入口。本机接口文档位于 `/docs`。

### 前端（零构建原生 ES Modules）

`frontend/index.html` 与 `frontend/styles.css` 搭配 `frontend/js/` 下的 9 个原生 ES Module（旧单文件 `frontend/app.js` 已移除）：

1. `state.js`：全局状态、草稿与会话管理（保证草稿验收清单不丢失、空行防错位）。
2. `api.js`：后端请求封装、匿名 `X-Client-Token` 携带与错误处理。
3. `quote-table.js`：行内即时编辑核价表、按品类联想与快捷芯片、城市档位切换联动。
4. `voice.js`：口头报价语音转写、混合数词与优惠解析及悬浮朗读条。
5. `elder.js`：长辈大字版视图、R3 超标文案修正、体面回绝话术与大字给师傅看。
6. `poster.js`：核价 PNG 长图绘制，排版防重叠，补充风险提示、待核实项与城市档位标注。
7. `assessment.js`：评估主流程、草稿验收勾选持久化、风控巡检卡与结论依据渲染。
8. `modals.js`：修换滑块试算器（实时同步）、三语气议价弹窗、租房维修助手、术语词典、实测反馈查询展示与同设备双报价单横向对比弹窗。
9. `main.js`：应用入口、路由模式切换与事件编排。

## 数据库与迁移

启动时通过 `PRAGMA user_version` 执行幂等迁移：

- **v1**：补充 `assessments.assessment_snapshot_json`。
- **v2**：补充 `items.brand_model`、`items.warranty`、`quote_line_items.unit`、`quote_line_items.confirmed`、`assessments.client_token` 列与索引 `idx_assessments_client_token`，并维护 `feedback`、`reference_details`、`migrations` 表。
- 已有参考价数据不覆盖，新记录保存规则版本、城市档位与完整评估快照；旧记录缺完整快照时按原日期重建分项，不可复原的低置信度零金额仅在读取时转为待核对。

回退前应先停止服务并备份数据库、上传目录与 `.env`。容器化部署时数据库路径通过 `REPAIR_DB_PATH=/app/data/repair_advisor.db` 指向持久化卷 `./data:/app/data`，原图挂载于 `./uploads:/app/backend/uploads`。

## 容器化部署

- **`Dockerfile`**：基于 `python:3.12-slim`，设置 `PYTHONDONTWRITEBYTECODE=1`、`PYTHONUNBUFFERED=1`、`REPAIR_DB_PATH=/app/data/repair_advisor.db`，安装 `requirements.txt`，复制 `backend/`、`frontend/`、`samples/`，创建 `/app/data` 与 `/app/backend/uploads`，暴露 `8000` 端口并配置基于 Python `urllib.request` 请求 `/api/health` 的 `HEALTHCHECK`。
- **`.dockerignore`**：排除 `.venv/`、`venv/`、`.git/`、`__pycache__/`、`*.py[cod]`、`.pytest_cache/`、`.env`、`backend/repair_advisor.db`、`backend/uploads/*`、`data/`、`uploads/`、`.DS_Store`、`*.cmd`、`work/`。
- **`docker-compose.yml`**：定义单服务 `xiuchacha`，端口 `${PORT:-8000}:8000`，挂载持久化卷并注入带安全默认值的环境变量。

## 验证及客观局限

- **自动化测试**：**85/85 pytest 全部通过**（原 `test_advisor.py` 22 项 + `test_v2.py` 22 项 + 新增 `test_v3.py` 41 项；注：`test_advisor.py:598` 配合 v2 迁移由 `user_version == 1` 适配为 `>= 1`）。
- **浏览器端到端实测**：`/`、`/standard`、`/senior` 在 `1280×900`、`768×800`、`390×844` 三个视口实机巡检通过（0 控制台 error、全量 HTTP 200、0 横向溢出），完整验证空行防错位、长辈版 R3 超标文案、未保存草稿验收勾不丢与保存持久化、改价后试算器实时同步、长图长项目名换行防重叠、城市档位缩放、铜管一键切「米」、括号优惠不翻负、双报价单对比、反馈闭环查询、口头报价增强与 6 大砍价说辞芯片。
- **客观局限**：
  - 尚未进行公网部署与实测。
  - 45 条参考价及城市档位系数（`1.15×` / `1.0×` / `0.90×`）均为演示参考与系数估算，非独立实采价。
  - 在线多模态 OCR 与模型改写 API 需自备密钥并在本机实测连通性与准确率。
  - 无账号密码认证体系，仅提供 `X-Client-Token` 匿名会话隔离与单进程内存滑动窗口限流，不宜直接暴露到公网多租户环境。
