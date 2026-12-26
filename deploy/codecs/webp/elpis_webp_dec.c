// SPDX-License-Identifier: MIT
// deploy/codecs/webp/elpis_webp_dec.c — WebP decoding for the image thread: first frame as RGBA, like Pillow (WebPAnimDecoder).
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "src/webp/decode.h"
#include "src/webp/demux.h"

// First frame of the stream as RGBA (`width` × `height` × 4 bytes, freed with free); NULL if the stream is rejected.
uint8_t* elpis_webp_decode(const uint8_t* data, size_t size, int* width, int* height) {
  WebPData stream = {data, size};
  WebPAnimDecoderOptions options;
  if (!WebPAnimDecoderOptionsInit(&options)) return NULL;
  options.color_mode = MODE_RGBA;
  options.use_threads = 0;
  WebPAnimDecoder* decoder = WebPAnimDecoderNew(&stream, &options);
  if (decoder == NULL) return NULL;
  WebPAnimInfo info;
  uint8_t* image = NULL;
  uint8_t* output = NULL;
  int timestamp = 0;
  if (WebPAnimDecoderGetInfo(decoder, &info) && WebPAnimDecoderGetNext(decoder, &image, &timestamp)) {
    const size_t n = (size_t)info.canvas_width * info.canvas_height * 4;
    output = (uint8_t*)malloc(n);
    if (output != NULL) {
      memcpy(output, image, n);
      *width = (int)info.canvas_width;
      *height = (int)info.canvas_height;
    }
  }
  WebPAnimDecoderDelete(decoder);
  return output;
}
