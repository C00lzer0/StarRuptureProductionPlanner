# SaveDecoder.ps1 - Decodes a compressed StarRupture save file into JSON
# Usage: .\SaveDecoder.ps1 [-InputFile] "savefile.sav" [-OutputFile] "output.json"
# Attention: My 13.9 MByte save file results in a 186 MByte json file!

param(
    [Parameter(Mandatory=$true)]
    [string]$InputFile,

    [string]$OutputFile = "output.json"
)

$data = [System.IO.File]::ReadAllBytes($InputFile)

# 4 Byte length (Little Endian)
$length = [BitConverter]::ToUInt32($data,0)
Write-Host "Headerwert: $length"

# Skip zlib header (78 9C)
$compressed = $data[6..($data.Length-1)]

$input = New-Object System.IO.MemoryStream(,$compressed)

$deflate = New-Object System.IO.Compression.DeflateStream(
    $input,
    [System.IO.Compression.CompressionMode]::Decompress
)

$output = New-Object System.IO.MemoryStream

try {
    $deflate.CopyTo($output)

    $bytes = $output.ToArray()

    Write-Host "Decompressed Bytes: $($bytes.Length)"

    $json = [System.Text.Encoding]::UTF8.GetString($bytes)

   [System.IO.File]::WriteAllText(
    $OutputFile,
    $json,
    [System.Text.Encoding]::UTF8
   )

   Write-Host "Saved: $OutputFile"
}
finally {
    $deflate.Dispose()
    $input.Dispose()
    $output.Dispose()
}