# GDAL Tile Generation

The tiles and the preview HTML were created using the **GDAL** tool.

## Download

> https://www.gisinternals.com/release.php
>
> Select the **MSVC 2022 x64** compiler, then download and install the **`gdal-******-x64-core.msi`** file.
>
> **Important:** You must manually add the installation path `C:\Program Files\GDAL` to your system's `PATH` environment variable.

## Execution

Navigate to the folder containing the `Map.png` file, open a console window there, and run the following command:

```bash
gdal raster tile --tiling-scheme raster --min-zoom 0 --max-zoom 5 --tile-size 256 --output-format webp -i Map.png -o tiles
```