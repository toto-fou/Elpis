// SPDX-License-Identifier: MIT
// deploy/codecs/webp/elpis_webp_enc.c — lossy WebP encoding for the image thread, Pillow's settings (default preset, alpha_quality 100).
#include <stdint.h>
#include <stdlib.h>

#include "src/webp/encode.h"

// RGBA image → WebP (`*size` bytes, freed with elpis_webp_free); NULL on failure.
uint8_t* elpis_webp_encode(const uint8_t* rgba, int width, int height, float quality, int method, size_t* size) {
  WebPConfig config;
  WebPPicture image;
  WebPMemoryWriter writer;
  if (!WebPConfigPreset(&config, WEBP_PRESET_DEFAULT, quality)) return NULL;
  config.method = method;
  config.alpha_quality = 100;
  config.exact = 0;
  if (!WebPValidateConfig(&config) || !WebPPictureInit(&image)) return NULL;
  image.width = width;
  image.height = height;
  if (!WebPPictureImportRGBA(&image, rgba, width * 4)) {
    WebPPictureFree(&image);
    return NULL;
  }
  WebPMemoryWriterInit(&writer);
  image.writer = WebPMemoryWrite;
  image.custom_ptr = &writer;
  const int ok = WebPEncode(&config, &image);
  WebPPictureFree(&image);
  if (!ok) {
    WebPMemoryWriterClear(&writer);
    return NULL;
  }
  *size = writer.size;
  return writer.mem;
}

// Frees a buffer returned by elpis_webp_encode.
void elpis_webp_free(void* buffer) { WebPFree(buffer); }
