package thumbnail

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"

	"golang.org/x/image/draw"
	"golang.org/x/image/webp"
)

const (
	// MaxBytes and MaxSide bound the source image.
	MaxBytes = 20 << 20
	MaxSide  = 8192
	// StoredMaxBytes and StoredMaxSide bound the stored file when it is read back; the CLI writes Size px, so
	// anything larger was not written by it.
	StoredMaxBytes = 1 << 20
	StoredMaxSide  = 1024
	// Size is the stored square's side in pixels.
	Size = 256
)

// Reasons an image is refused.
const (
	Unsupported   = "unsupported"
	TooLarge      = "too_large"
	TooManyPixels = "too_many_pixels"
	Animated      = "animated"
	Unreadable    = "unreadable"
)

type Rejected struct{ Reason string }

func (r *Rejected) Error() string { return "image refused: " + r.Reason }

type Info struct {
	Format        string
	Width, Height int
}

// Inspect judges an image from its size and headers before anything is decoded, so a huge or animated file never is.
func Inspect(data []byte, size int64) (Info, error) {
	if size > MaxBytes {
		return Info{}, &Rejected{TooLarge}
	}
	info, reason := header(data)
	if reason == "" && (info.Width <= 0 || info.Height <= 0) {
		reason = Unreadable
	}
	if reason == "" && (info.Width > MaxSide || info.Height > MaxSide) {
		reason = TooManyPixels
	}
	if reason != "" {
		return Info{}, &Rejected{reason}
	}
	return info, nil
}

func header(data []byte) (Info, string) {
	switch {
	case bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")):
		if len(data) < 24 || string(data[12:16]) != "IHDR" {
			return Info{}, Unreadable
		}
		w, h := binary.BigEndian.Uint32(data[16:]), binary.BigEndian.Uint32(data[20:])
		// Clamp before converting so a 32-bit int cannot wrap a huge side to a small one.
		return Info{"png", clampSide(w), clampSide(h)}, ""
	case bytes.HasPrefix(data, []byte{0xFF, 0xD8, 0xFF}):
		w, h, ok := jpegSize(data)
		if !ok {
			return Info{}, Unreadable
		}
		return Info{"jpeg", w, h}, ""
	case bytes.HasPrefix(data, []byte("GIF87a")) || bytes.HasPrefix(data, []byte("GIF89a")):
		if len(data) < 10 {
			return Info{}, Unreadable
		}
		return Info{"gif", int(binary.LittleEndian.Uint16(data[6:])), int(binary.LittleEndian.Uint16(data[8:]))}, ""
	case len(data) >= 12 && string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP":
		return webpSize(data)
	}
	return Info{}, Unsupported
}

func clampSide(v uint32) int {
	if v > MaxSide {
		return MaxSide + 1
	}
	return int(v)
}

func webpSize(data []byte) (Info, string) {
	if len(data) < 20 {
		return Info{}, Unreadable
	}
	payload := data[20:]
	switch string(data[12:16]) {
	case "VP8 ":
		if len(payload) < 10 || !bytes.Equal(payload[3:6], []byte{0x9d, 0x01, 0x2a}) {
			return Info{}, Unreadable
		}
		return Info{"webp", int(binary.LittleEndian.Uint16(payload[6:]) & 0x3fff), int(binary.LittleEndian.Uint16(payload[8:]) & 0x3fff)}, ""
	case "VP8L":
		if len(payload) < 5 || payload[0] != 0x2f {
			return Info{}, Unreadable
		}
		bits := binary.LittleEndian.Uint32(payload[1:])
		return Info{"webp", int(bits&0x3fff) + 1, int(bits>>14&0x3fff) + 1}, ""
	case "VP8X":
		if len(payload) < 10 {
			return Info{}, Unreadable
		}
		if payload[0]&0x02 != 0 {
			return Info{}, Animated
		}
		return Info{"webp", int(uint24(payload[4:])) + 1, int(uint24(payload[7:])) + 1}, ""
	}
	return Info{}, Unreadable
}

func uint24(b []byte) uint32 { return uint32(b[0]) | uint32(b[1])<<8 | uint32(b[2])<<16 }

// jpegSegments calls visit with each marker and its payload up to the first frame header, scan or end.
func jpegSegments(data []byte, visit func(marker byte, payload []byte) bool) {
	for i := 2; i+4 <= len(data); {
		// Skip stray bytes between segments, as the decoders do.
		if data[i] != 0xFF {
			i++
			continue
		}
		marker := data[i+1]
		if marker == 0xFF {
			i++
			continue
		}
		if marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
			i += 2
			continue
		}
		if marker == 0xD9 || marker == 0xDA {
			return
		}
		length := int(binary.BigEndian.Uint16(data[i+2:]))
		if length < 2 || i+2+length > len(data) {
			return
		}
		if !visit(marker, data[i+4:i+2+length]) {
			return
		}
		i += 2 + length
	}
}

func isSOF(marker byte) bool {
	return marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC
}

func jpegSize(data []byte) (w, h int, ok bool) {
	jpegSegments(data, func(marker byte, payload []byte) bool {
		if !isSOF(marker) {
			return true
		}
		if len(payload) >= 5 {
			h, w, ok = int(binary.BigEndian.Uint16(payload[1:])), int(binary.BigEndian.Uint16(payload[3:])), true
		}
		return false
	})
	return w, h, ok
}

// JPEGOrientation reads the EXIF orientation (1 to 8) of a JPEG; anything absent or malformed reads as 1.
func JPEGOrientation(data []byte) int {
	if !bytes.HasPrefix(data, []byte{0xFF, 0xD8}) {
		return 1
	}
	orientation := 1
	jpegSegments(data, func(marker byte, payload []byte) bool {
		if marker != 0xE1 || !bytes.HasPrefix(payload, []byte("Exif\x00\x00")) {
			return !isSOF(marker)
		}
		if o := tiffOrientation(payload[6:]); o >= 1 && o <= 8 {
			orientation = o
		}
		return false
	})
	return orientation
}

func tiffOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 0
	}
	var order binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 0
	}
	if order.Uint16(tiff[2:]) != 42 {
		return 0
	}
	ifd := uint64(order.Uint32(tiff[4:]))
	if ifd+2 > uint64(len(tiff)) {
		return 0
	}
	count := uint64(order.Uint16(tiff[ifd:]))
	for i := uint64(0); i < count; i++ {
		entry := ifd + 2 + 12*i
		if entry+12 > uint64(len(tiff)) {
			return 0
		}
		if order.Uint16(tiff[entry:]) == 0x0112 && order.Uint16(tiff[entry+2:]) == 3 && order.Uint32(tiff[entry+4:]) == 1 {
			return int(order.Uint16(tiff[entry+8:]))
		}
	}
	return 0
}

// Orient turns a picture stored with EXIF orientation o upright.
func Orient(src *image.NRGBA, o int) *image.NRGBA {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	dw, dh := w, h
	if o >= 5 && o <= 8 {
		dw, dh = h, w
	}
	dst := image.NewNRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var dx, dy int
			switch o {
			case 2:
				dx, dy = w-1-x, y
			case 3:
				dx, dy = w-1-x, h-1-y
			case 4:
				dx, dy = x, h-1-y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = h-1-y, x
			case 7:
				dx, dy = h-1-y, w-1-x
			case 8:
				dx, dy = y, w-1-x
			default:
				dx, dy = x, y
			}
			dst.SetNRGBA(dx, dy, src.NRGBAAt(b.Min.X+x, b.Min.Y+y))
		}
	}
	return dst
}

// CenterSquare is the largest square centered in r.
func CenterSquare(r image.Rectangle) image.Rectangle {
	side := min(r.Dx(), r.Dy())
	x, y := r.Min.X+(r.Dx()-side)/2, r.Min.Y+(r.Dy()-side)/2
	return image.Rect(x, y, x+side, y+side)
}

var codecs = map[string]struct {
	config func(io.Reader) (image.Config, error)
	decode func(io.Reader) (image.Image, error)
}{
	"png":  {png.DecodeConfig, png.Decode},
	"jpeg": {jpeg.DecodeConfig, jpeg.Decode},
	"gif":  {gif.DecodeConfig, gif.Decode},
	"webp": {webp.DecodeConfig, webp.Decode},
}

// Make turns an image file's bytes into the stored thumbnail: the upright center square at Size × Size, as PNG.
func Make(data []byte) ([]byte, error) {
	info, err := Inspect(data, int64(len(data)))
	if err != nil {
		return nil, err
	}
	codec := codecs[info.Format]
	// Check the decoder's own image size before decoding: the header check reads the size its own way, and only
	// the decoder's size bounds what decoding allocates.
	config, err := codec.config(bytes.NewReader(data))
	if err != nil {
		return nil, &Rejected{Unreadable}
	}
	if config.Width > MaxSide || config.Height > MaxSide {
		return nil, &Rejected{TooManyPixels}
	}
	if config.Width != info.Width || config.Height != info.Height {
		return nil, &Rejected{Unreadable}
	}
	src, err := codec.decode(bytes.NewReader(data))
	if err != nil || src.Bounds().Empty() {
		return nil, &Rejected{Unreadable}
	}
	dst := image.NewNRGBA(image.Rect(0, 0, Size, Size))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, CenterSquare(src.Bounds()), draw.Src, nil)
	// The center square turns with the picture, so turning the small result matches turning the source.
	if info.Format == "jpeg" {
		dst = Orient(dst, JPEGOrientation(data))
	}
	var out bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.BestCompression}).Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
