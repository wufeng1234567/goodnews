import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const MAX_TEXT_CHARS = 4000

/**
 * Windows 自带 OCR（Windows.Media.Ocr）。
 * 用内存流读取图片，避免 GetFileFromPathAsync 在部分环境下的路径解析问题。
 */
const OCR_SCRIPT = [
  'param([Parameter(Mandatory = $true)][string]$Path)',
  '',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '',
  '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  "  $_.Name -eq 'AsTask' -and",
  '  $_.GetParameters().Count -eq 1 -and',
  "  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
  '})[0]',
  '',
  'function Await($WinRtTask, $ResultType) {',
  '  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)',
  '  $netTask = $asTask.Invoke($null, @($WinRtTask))',
  '  try {',
  '    $netTask.Wait(20000) | Out-Null',
  '  } catch {',
  '    if ($netTask.Exception -and $netTask.Exception.InnerException) {',
  '      throw $netTask.Exception.InnerException',
  '    }',
  '    throw',
  '  }',
  '  $netTask.Result',
  '}',
  '',
  '[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null',
  '',
  '$bytes = [System.IO.File]::ReadAllBytes($Path)',
  '$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream',
  '$writer = New-Object Windows.Storage.Streams.DataWriter($stream)',
  '$writer.WriteBytes($bytes)',
  'Await ($writer.StoreAsync()) ([uint32]) | Out-Null',
  '$writer.DetachStream() | Out-Null',
  '$stream.Seek(0)',
  '',
  '$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '',
  "$language = New-Object Windows.Globalization.Language 'zh-Hans-CN'",
  '$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)',
  'if ($null -eq $engine) {',
  '  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
  '}',
  'if ($null -eq $engine) {',
  '  Write-Output "NO_ENGINE"',
  '  exit 1',
  '}',
  '',
  '$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  '$text = ($result.Lines | ForEach-Object { $_.Text }) -join [Environment]::NewLine',
  'Write-Output "---TEXT---"',
  'Write-Output $text',
  ''
].join('\n')

/** 中文 OCR 常把每个字拆成空格，这里只压缩中日韩字符与全角标点之间的空白。 */
const CJK = '\\u3400-\\u9fff\\u3000-\\u303f\\uff00-\\uffef'
const CJK_GAP = new RegExp(`(?<=[${CJK}])[ \\t]+(?=[${CJK}])`, 'g')

export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(CJK_GAP, '').replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .slice(0, MAX_TEXT_CHARS)
}

export function parseOcrOutput(stdout: string): string {
  const marker = '---TEXT---'
  const index = stdout.indexOf(marker)
  if (index < 0) return ''
  return cleanOcrText(stdout.slice(index + marker.length))
}

export type OcrOptions = {
  dataDir: string
  timeoutMs?: number
}

/**
 * 识别图片中的文字。识不出来、系统不支持和超时都返回空字符串，不阻塞上传。
 * 仅 Windows 可用：复用系统自带 OCR 引擎，不引入额外依赖。
 */
export async function recognizeImage(filePath: string, options: OcrOptions): Promise<string> {
  if (process.platform !== 'win32') return ''
  if (!existsSync(filePath)) return ''

  const dir = join(options.dataDir, 'ocr')
  mkdirSync(dir, { recursive: true })
  const scriptPath = join(dir, 'windows-ocr.ps1')
  writeFileSync(scriptPath, OCR_SCRIPT, 'utf8')

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-Path',
        filePath
      ],
      {
        timeout: options.timeoutMs ?? 20_000,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024
      }
    )
    return parseOcrOutput(stdout)
  } catch {
    return ''
  }
}