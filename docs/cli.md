[首页](../README.md) / 本地 CLI

# 跨引擎同步、复用与考试锁

使用 Node.js 24.11 或更高版本，无需安装额外依赖。CLI 与 Web 控制台独立运行，互不干扰数据目录。只使用自己的工作目录和已审查的程序。命令以 JSON 返回结果。

## 初始化

把 [lab.example.json](../examples/lab.example.json) 另存为工作目录下的 `lab.json`。创建 `default` 子目录，放入 [catalog.example.json](../examples/catalog.example.json) 并改名为 `catalog.json`。准备下列文件，内容由自己提供。示例考试至少注册一条有名称的 `node:test` 测试。

```text
lab.json
default/
  catalog.json
  assets/palette.txt
  skills/contrast/SKILL.md
  work/shape.test.mjs
  work/output/result.txt
```

从仓库根目录运行。用 `--config` 或环境变量 `LAB_CONFIG` 指定配置文件，以下命令假定已设置后者。根目录由 `LAB_HOME` 或配置中的 `root` 指定，相对路径从配置文件所在目录解析。默认根为当前目录，租户只有 `default`，无同步目标，无外部站点。可用 `tenants` 列表和 `--tenant` 选取独立子目录。每个租户有自己的目录清单、状态和锁。标识只允许小写字母开头，后接小写字母、数字、下划线或短横线，最多 48 字符。可选的 `LAB_SITE` 覆盖 HTTPS 站点，仅作配置展示，命令不发请求。

## 同步

```sh
node cli/cli.mjs config
node cli/cli.mjs sync --skill contrast
node cli/cli.mjs sync --skill contrast --apply
```

首次只看计划。每个引擎在 `harnesses/` 下配置独立目录。将引擎的技能搜索路径指向该目录。`copy` 逐文件核对 SHA-256，只更新本工具上次同步后没被改动的副本，旧副本保存在 `state/backups/`。`link` 建目录链接，在 Windows 上使用目录联接，源文件变化立即可见。冲突会阻止整批开始。同步开始后的磁盘错误可能只完成部分目标，重新预览并检查备份。源目录只放允许分发的材料，不接受隐藏条目、嵌套链接、硬链接文件和超过 8 MiB 的单文件。

## 复用

```sh
node cli/cli.mjs reuse find --task shape --query chart
node cli/cli.mjs reuse open --task shape --ref palette
node cli/cli.mjs reuse use --task shape --ref palette --action "Checked chart colors" --proof work/output/result.txt
node cli/cli.mjs reuse check --task shape
```

搜索只推荐当前租户启用的资源。打开返回相对位置。实际使用要求同一工单按顺序选取同一版本和内容，给出用途及独立的非空产物。检查时逐项重核最新使用记录的资源和产物摘要。更改后重新走完三步。重复同一记录不会增加使用数。这些记录说明操作者提交了哪些依据，是否真正采用仍需人工复核。

## 锁定和验收

```sh
node cli/cli.mjs lock-exam --task shape --exam work/shape.test.mjs
node cli/cli.mjs verify-exam --task shape --pin <digest>
node cli/cli.mjs gate --task shape --pin <digest>
```

用第一步返回的 `pin` 替换占位符并独立保存。可重复 `--exam` 指定多个文件。锁只写一次，包含租户、工单、运行方式和每题摘要。后两条命令都真实执行试题，完整 `gate` 还在执行前后要求通过复用检查。仅运行 `work/` 下明确指定的测试文件，逐个进程限时 30 秒。锁或试题缺失、被改写返回 23，发现跳过、待办或禁用检查的选项返回 24，其他失败返回 1。检查试题自身和运行结果，不锁定传递依赖。

测试会以本机用户权限运行。摘要用于前后比对，无法防止恶意程序在运行中临时改写再复原。只执行可信试题，并保护配置、检查依据与状态目录。写操作互斥。异常中断后，确认没有并发写入并检查备份，再处理可能残留的 `state/busy` 空目录。

运行 `node --test cli/cli.test.mjs` 可用临时目录离线复验，包含双引擎、冲突保护、复用证据、考试改写及真实子进程测试。
