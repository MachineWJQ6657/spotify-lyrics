# Writes src/lib/chinese-forms-table.ts: the traditional Chinese characters that simplified Chinese writes
# otherwise, with their simplified forms, taken from the character mapping Windows itself uses
# (LCMapString through StrConv). The app compares song titles and artist names with it: Spotify may show a
# name in traditional characters where a lyric source lists it in simplified ones (src/lib/chinese-forms.ts).
# This file is kept in ASCII: Windows PowerShell reads a script without a byte order mark in the system's code page.
#
#   powershell -File scripts\generate-chinese-forms.ps1
#
# Only U+4E00..U+9FFF is asked: the mapping answers "?" for characters outside the system's Chinese code page.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName Microsoft.VisualBasic
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$traditional = New-Object System.Text.StringBuilder
$simplified = New-Object System.Text.StringBuilder
for ($code = 0x4E00; $code -le 0x9FFF; $code++) {
  $character = [string][char]$code
  $mapped = [Microsoft.VisualBasic.Strings]::StrConv($character, [Microsoft.VisualBasic.VbStrConv]::SimplifiedChinese, 0x0804)
  if ($mapped.Length -ne 1 -or $mapped -eq $character) { continue }
  $mappedCode = [int][char]$mapped
  if ($mappedCode -lt 0x4E00 -or $mappedCode -gt 0x9FFF) { continue }
  [void]$traditional.Append($character)
  [void]$simplified.Append($mapped)
}
$lines = @(
  '// Written by scripts/generate-chinese-forms.ps1 from the character mapping of Windows; not edited by hand.',
  '// The two strings run in step: a character of the first is written in simplified Chinese as the character at',
  '// the same place in the second.',
  "export const TRADITIONAL_FORMS = '$($traditional.ToString())' // i18n-ignore: a character table, not interface text",
  "export const SIMPLIFIED_FORMS = '$($simplified.ToString())' // i18n-ignore: a character table, not interface text",
  ''
)
[System.IO.File]::WriteAllText((Join-Path $root 'src\lib\chinese-forms-table.ts'), ($lines -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
"pairs written: $($traditional.Length)"
