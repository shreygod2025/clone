<#
.SYNOPSIS
Uploads all 14 offering proposal PDFs from Desktop\uploads to the AWS Lightsail backend server.

.EXAMPLE
.\scripts\upload_brochures_to_lightsail.ps1 -LightsailHost "13.232.x.x" -KeyPath "C:\path\to\lightsail.pem"
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$LightsailHost,

    [Parameter(Mandatory = $true)]
    [string]$KeyPath,

    [string]$LightsailUser = "ubuntu",
    [string]$SourceDir = "$env:USERPROFILE\Desktop\uploads",
    [string]$RemoteDir = "/home/ubuntu/app/backend/uploads/school_brochures"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $SourceDir)) {
    throw "Source folder not found: $SourceDir"
}
if (-not (Test-Path $KeyPath)) {
    throw "SSH key file not found: $KeyPath"
}

$pdfs = Get-ChildItem -Path $SourceDir -Filter "*.pdf"
if ($pdfs.Count -eq 0) {
    throw "No PDF files found in $SourceDir"
}

Write-Host "Found $($pdfs.Count) PDF(s) in $SourceDir" -ForegroundColor Cyan

# Ensure remote directory exists
ssh -i $KeyPath -o StrictHostKeyChecking=accept-new "$LightsailUser@$LightsailHost" "mkdir -p '$RemoteDir' '/home/ubuntu/app/backend/uploads/generated_proposals'"

# Upload all PDFs preserving exact filenames
foreach ($pdf in $pdfs) {
    $sizeMb = [math]::Round($pdf.Length / 1MB, 2)
    Write-Host "Uploading $($pdf.Name) ($sizeMb MB)..." -ForegroundColor Yellow
    scp -i $KeyPath -o StrictHostKeyChecking=accept-new "$($pdf.FullName)" "${LightsailUser}@${LightsailHost}:${RemoteDir}/"
}

Write-Host "Verifying files on AWS Lightsail..." -ForegroundColor Cyan
ssh -i $KeyPath "$LightsailUser@$LightsailHost" "ls -lh '$RemoteDir'"
Write-Host "Done! All $($pdfs.Count) proposal PDFs are now on your AWS Lightsail server." -ForegroundColor Green
