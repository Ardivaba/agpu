/* net_qr.h — QR codes for join links (byte mode, level M, versions 1..10). See net_qr.c. */
#ifndef SGPU_NET_QR_H
#define SGPU_NET_QR_H

#include <stdint.h>

#define SG_NET_QR_MAX 57   /* version 10: 57 x 57 modules */

/* Encodes text (up to 213 bytes) into modules (size * size bytes, 1 = dark, row by row from the top left; give it
   SG_NET_QR_MAX * SG_NET_QR_MAX). Returns the size in modules (21..57), 0 when the text is too long. */
int sg_net_qr_encode(const char* text, uint8_t* modules);

#endif
