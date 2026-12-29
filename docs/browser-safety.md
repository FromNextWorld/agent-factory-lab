[首页](../README.md) / 自动化约束

# 自动化取证时保持静音

在独立、获准使用的自动化会话中操作。外站、重定向、弹窗、直播和带音轨的本地预览一律按有声媒体处理。不接管已有页面，不抢焦点，不移动鼠标，不改系统音量。

## 打开前

- 用 Playwright、Puppeteer 或命令行启动 Chromium、Chrome、Edge 时，从进程启动就加 `--mute-audio`。使用 CDP 时也要确认被连接的独立进程从启动就带了这个参数。无法确认就停止。
- 仅在操作者明确要求本次外放并设置 `ALLOW_BROWSER_AUDIO=1` 时，才可对该次外部浏览器试听省略启动静音参数。不要把开关持久化。
- 本地检查优先读元数据。用 ffplay 看画面时加 `-an`。只需读音轨信息时用 ffprobe，避免播放。无显示窗口本身不能保证无声。

## 每次加载后先静音

用 Orca 内置浏览器时，记录本次创建的页面标识。`orca tab create` 或 `orca goto` 加载后，第一个页面操作必须是下面的 `orca eval`。它将现有媒体静音、音量置零、暂停，再监视动态插入。每个新文档都重新执行，确认返回 `muted` 后再取数或截图。

```sh
orca eval --page <page-id> --expression "(()=>{const m=e=>{e.muted=true;e.volume=0;try{e.pause()}catch{}};document.querySelectorAll('video,audio').forEach(m);if(!window.__orcaMuteObs){window.__orcaMuteObs=new MutationObserver(()=>document.querySelectorAll('video,audio').forEach(m));window.__orcaMuteObs.observe(document.documentElement,{childList:true,subtree:true})}return 'muted'})()" --json
```

这里的占位符替换为本次页面标识。观察器只覆盖当前文档的媒体元素，无法保证跨域框架、Web Audio 或页面脚本重新开启声音后仍然静音。有这类风险时用从启动即静音的独立浏览器，无法保障则不打开。注入失败也立即关页。

## 当轮收尾

把关页放在 `finally` 中。取证完成、报错、取消和超时都在**当轮立即关闭**所有本次创建的页面，包括弹窗。Orca 用 `orca tab close --page <page-id>`，外部自动化释放自己的页面、上下文和进程。检查关闭结果再汇报，失败则记录缺口。绝不把自动化页面留到下一轮等答复。只有操作者当轮明确要求留给自己查看的指定页面可以保留。
