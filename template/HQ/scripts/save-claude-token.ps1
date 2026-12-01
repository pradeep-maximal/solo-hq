# Solo HQ: create a long-lived Claude token for dashboard jobs and save it privately.
$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot '..\private\claude_token.txt'
Write-Host "`nStep 1: sign in. A browser opens. Approve it, then come back here." -ForegroundColor Cyan
& claude setup-token
Write-Host "`nStep 2: copy the token printed above (the line starting sk-ant-oat01-)," -ForegroundColor Cyan
Write-Host "then paste it below and press Enter. It stays hidden while you paste." -ForegroundColor Cyan
$sec = Read-Host -AsSecureString 'Token'
$tok = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)).Trim()
if ($tok -notmatch '^sk-ant-') { Write-Host "That doesn't look like a token (should start with sk-ant-). Nothing saved." -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
[IO.File]::WriteAllText([IO.Path]::GetFullPath($file), $tok)
Write-Host "`nSaved. Dashboard jobs will now keep working after your sign-in expires. You can close this window." -ForegroundColor Green
Read-Host 'Press Enter to close'
