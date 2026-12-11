$ErrorActionPreference = 'Stop'
$taskName = 'RemNote-AI-Queue-Grader'
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}
Write-Host 'Autostart removed. Project files are preserved.'
