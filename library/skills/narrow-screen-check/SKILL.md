---
name: narrow-screen-check
description: 窄屏、大字号与关键线索安全区复验规范。适用于弹窗按钮、短片关键帧和侧栏面板的返工预防与验收。
---

# 窄屏与安全区复验规范

## 何时使用

- 页面需要同时适配桌面宽屏（`1280px`）与侧栏窄屏（`536px`、`292px`、`210px`）。
- 作品关键帧包含文字线索（例如《末班车》中的路线图与报站器），需确保窄画幅下不被裁切。

## 验收步骤

1. 在目标最窄宽度（例如 `210px`）检查水平滚动：`document.documentElement.scrollWidth <= document.documentElement.clientWidth`。
2. 逐个核对所有可见按钮与链接：不得超出视口边界，不得出现文字横向或纵向溢出截断。
3. 核对[细项检查表](references/checklist.md)并保留复验记录。
