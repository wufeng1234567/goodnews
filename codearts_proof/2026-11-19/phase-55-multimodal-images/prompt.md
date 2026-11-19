# 需求记录（2026-11-19，phase-55）

## 来源

用户原话：

> 他说看不到图片本身是什么意思？
> 你是提取文字了吗？
> 仔细查看 deepseek 的 api 上传图片识别代码
> deepseek 现在的 api 是有识别图片功能的

## 之前的错误假设

phase-53 假定「DeepSeek 官方模型没有视觉能力」，于是只做 OCR、把文字喂给模型，并在提示词里写死「你看不到图片像素」。这个假设是过时的。

## 实测事实

1. `GET https://api.deepseek.com/models` 返回的 `deepseek-flash`（DeepSeek-V4.1-Flash）带：
   - `input_modalities: ["text", "image"]`
   - `context_window: 1048576`
2. `POST /chat/completions` 传 `content: [{type:'text'}, {type:'image_url', ...}]` 返回 **200**，模型确实在分析图片。
3. 走完整 Agent 链路（`POST /agent/runs` + `imageIds`）提问「这张图里写了什么」，模型直接答出图片里的来源列表。

## 目标

1. 把图片以 `image_url`（data URL）直接传给模型，模型能看画面，而不是只能读 OCR 文字；
2. 只有模型确实支持图片输入时才内联图片，不支持的模型保持 OCR 文本兜底；
3. 控制单次请求体积，避免把大图塞进上下文。