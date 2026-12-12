package thumbnail

import (
	"bytes"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

func encodePNG(t *testing.T, img image.Image) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func filled(w, h int, c color.Color) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	return img
}

func pngChunk(kind string, data []byte) []byte {
	out := binary.BigEndian.AppendUint32(nil, uint32(len(data)))
	out = append(out, kind...)
	out = append(out, data...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(append([]byte(kind), data...)))
}

// apng inserts an acTL and fcTL after IHDR and a second frame after IDAT; decoders that ignore APNG see the default image.
func apng(t *testing.T, first []byte) []byte {
	t.Helper()
	ihdrEnd := 8 + 8 + 13 + 4
	actl := pngChunk("acTL", []byte{0, 0, 0, 2, 0, 0, 0, 0})
	fctl := pngChunk("fcTL", make([]byte, 26))
	iend := len(first) - 12
	fdat := pngChunk("fdAT", []byte{0, 0, 0, 2, 1, 2, 3})
	out := append([]byte{}, first[:ihdrEnd]...)
	out = append(out, actl...)
	out = append(out, fctl...)
	out = append(out, first[ihdrEnd:iend]...)
	out = append(out, fdat...)
	return append(out, first[iend:]...)
}

func pngHeader(w, h uint32) []byte {
	ihdr := binary.BigEndian.AppendUint32(nil, w)
	ihdr = binary.BigEndian.AppendUint32(ihdr, h)
	ihdr = append(ihdr, 8, 6, 0, 0, 0)
	return append([]byte("\x89PNG\r\n\x1a\n"), pngChunk("IHDR", ihdr)...)
}

func jpegHeader(w, h uint16) []byte {
	out := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 'J', 'F', 0xFF, 0xC2, 0, 11, 8}
	out = binary.BigEndian.AppendUint16(out, h)
	out = binary.BigEndian.AppendUint16(out, w)
	return append(out, 1, 1, 0x11, 0)
}

func gifHeader(w, h uint16) []byte {
	out := []byte("GIF89a")
	out = binary.LittleEndian.AppendUint16(out, w)
	return append(binary.LittleEndian.AppendUint16(out, h), 0, 0, 0)
}

func webpVP8X(w, h uint32, flags byte) []byte {
	payload := []byte{flags, 0, 0, 0}
	payload = append(payload, byte(w-1), byte((w-1)>>8), byte((w-1)>>16))
	payload = append(payload, byte(h-1), byte((h-1)>>8), byte((h-1)>>16))
	chunk := append([]byte("VP8X"), binary.LittleEndian.AppendUint32(nil, uint32(len(payload)))...)
	chunk = append(chunk, payload...)
	out := append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(4+len(chunk)))...)
	return append(append(out, "WEBP"...), chunk...)
}

func webpVP8L(w, h uint32) []byte {
	bits := (w - 1) | (h-1)<<14
	payload := append([]byte{0x2f}, binary.LittleEndian.AppendUint32(nil, bits)...)
	chunk := append([]byte("VP8L"), binary.LittleEndian.AppendUint32(nil, uint32(len(payload)))...)
	chunk = append(chunk, payload...)
	out := append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(4+len(chunk)))...)
	return append(append(out, "WEBP"...), chunk...)
}

func testdata(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestInspectHeaders(t *testing.T) {
	small := encodePNG(t, filled(3, 2, color.White))
	for _, tt := range []struct {
		name   string
		data   []byte
		size   int64
		format string
		w, h   int
		reason string
	}{
		{"png", small, 0, "png", 3, 2, ""},
		{"png 8192 square is allowed", pngHeader(8192, 8192), 0, "png", 8192, 8192, ""},
		{"png 30000 square", pngHeader(30000, 30000), 0, "", 0, 0, TooManyPixels},
		{"png one side over", pngHeader(8193, 1), 0, "", 0, 0, TooManyPixels},
		{"png zero width", pngHeader(0, 5), 0, "", 0, 0, Unreadable},
		{"jpeg sof after app segment", jpegHeader(640, 480), 0, "jpeg", 640, 480, ""},
		{"jpeg 30000 square", jpegHeader(30000, 30000), 0, "", 0, 0, TooManyPixels},
		{"jpeg without sof", []byte{0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2}, 0, "", 0, 0, Unreadable},
		{"cmyk jpeg", testdata(t, "video-001.cmyk.jpeg"), 0, "jpeg", 150, 103, ""},
		{"gif", gifHeader(7, 9), 0, "gif", 7, 9, ""},
		{"gif 30000 square", gifHeader(30000, 30000), 0, "", 0, 0, TooManyPixels},
		{"webp lossy", testdata(t, "blue-purple-pink.lossy.webp"), 0, "webp", 0, 0, ""},
		{"webp lossless", webpVP8L(10, 20), 0, "webp", 10, 20, ""},
		{"webp extended", webpVP8X(300, 200, 0x10), 0, "webp", 300, 200, ""},
		{"webp 30000 square", webpVP8X(30000, 30000, 0), 0, "", 0, 0, TooManyPixels},
		{"animated webp", webpVP8X(10, 10, 0x02), 0, "", 0, 0, Animated},
		{"svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`), 0, "", 0, 0, Unsupported},
		{"svg with xml prolog", []byte(`<?xml version="1.0"?><svg/>`), 0, "", 0, 0, Unsupported},
		{"empty", nil, 0, "", 0, 0, Unsupported},
		{"bmp", []byte("BM\x00\x00\x00\x00"), 0, "", 0, 0, Unsupported},
		{"truncated png header", small[:20], 0, "", 0, 0, Unreadable},
		{"truncated webp header", webpVP8X(10, 10, 0)[:20], 0, "", 0, 0, Unreadable},
		{"over 20 MB", small, MaxBytes + 1, "", 0, 0, TooLarge},
		{"exactly 20 MB", small, MaxBytes, "png", 3, 2, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			size := tt.size
			if size == 0 {
				size = int64(len(tt.data))
			}
			got, err := Inspect(tt.data, size)
			if tt.reason != "" {
				var rejected *Rejected
				if !errors.As(err, &rejected) || rejected.Reason != tt.reason {
					t.Fatalf("got %+v %v, want %s", got, err, tt.reason)
				}
				return
			}
			if err != nil || got.Format != tt.format || (tt.w != 0 && (got.Width != tt.w || got.Height != tt.h)) {
				t.Fatalf("got %+v %v", got, err)
			}
		})
	}
}

func TestCenterSquare(t *testing.T) {
	for _, tt := range []struct {
		name string
		in   image.Rectangle
		want image.Rectangle
	}{
		{"landscape", image.Rect(0, 0, 300, 100), image.Rect(100, 0, 200, 100)},
		{"portrait", image.Rect(0, 0, 100, 301), image.Rect(0, 100, 100, 200)},
		{"square", image.Rect(0, 0, 50, 50), image.Rect(0, 0, 50, 50)},
		{"one pixel", image.Rect(0, 0, 1, 1), image.Rect(0, 0, 1, 1)},
		{"one by many", image.Rect(0, 0, 1, 900), image.Rect(0, 449, 1, 450)},
		{"offset bounds", image.Rect(10, 20, 40, 30), image.Rect(20, 20, 30, 30)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := CenterSquare(tt.in); got != tt.want {
				t.Fatalf("got %v, want %v", got, tt.want)
			}
		})
	}
}

// exifJPEG inserts an APP1 Exif segment carrying orientation o right after SOI.
func exifJPEG(t *testing.T, img image.Image, o uint16, bigEndian bool) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, &jpeg.Options{Quality: 100}); err != nil {
		t.Fatal(err)
	}
	return withExif(b.Bytes(), exifPayload(o, bigEndian))
}

func exifPayload(o uint16, bigEndian bool) []byte {
	var order binary.AppendByteOrder = binary.LittleEndian
	tiff := []byte("II")
	if bigEndian {
		order, tiff = binary.BigEndian, []byte("MM")
	}
	tiff = order.AppendUint16(tiff, 42)
	tiff = order.AppendUint32(tiff, 8)
	tiff = order.AppendUint16(tiff, 2)
	// An unrelated tag first, so the parser has to walk entries.
	tiff = order.AppendUint16(tiff, 0x010F)
	tiff = order.AppendUint16(tiff, 2)
	tiff = order.AppendUint32(tiff, 4)
	tiff = append(tiff, 'a', 'b', 'c', 0)
	tiff = order.AppendUint16(tiff, 0x0112)
	tiff = order.AppendUint16(tiff, 3)
	tiff = order.AppendUint32(tiff, 1)
	tiff = order.AppendUint16(tiff, o)
	tiff = order.AppendUint16(tiff, 0)
	tiff = order.AppendUint32(tiff, 0)
	return append([]byte("Exif\x00\x00"), tiff...)
}

func withExif(data, payload []byte) []byte {
	segment := []byte{0xFF, 0xE1}
	segment = binary.BigEndian.AppendUint16(segment, uint16(len(payload)+2))
	segment = append(segment, payload...)
	out := append([]byte{}, data[:2]...)
	out = append(out, segment...)
	return append(out, data[2:]...)
}

func TestJPEGOrientation(t *testing.T) {
	plain := exifJPEG(t, filled(4, 4, color.White), 1, false)
	for _, tt := range []struct {
		name string
		data []byte
		want int
	}{
		{"little endian 6", exifJPEG(t, filled(4, 4, color.White), 6, false), 6},
		{"big endian 8", exifJPEG(t, filled(4, 4, color.White), 8, true), 8},
		{"normal", plain, 1},
		{"no exif", plain[:2+0], 1},
		{"out of range value", exifJPEG(t, filled(4, 4, color.White), 9, false), 1},
		{"truncated exif", withExif([]byte{0xFF, 0xD8, 0xFF, 0xD9}, exifPayload(6, false)[:20]), 1},
		{"not jpeg", []byte("GIF89a"), 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := JPEGOrientation(tt.data); got != tt.want {
				t.Fatalf("got %d, want %d", got, tt.want)
			}
		})
	}
}

// Each orientation maps the stored top-left pixel to where the viewer shows it.
func TestOrient(t *testing.T) {
	red := color.NRGBA{255, 0, 0, 255}
	src := filled(3, 2, color.NRGBA{0, 0, 0, 255})
	src.Set(0, 0, red)
	for o, want := range map[int]struct {
		w, h, x, y int
	}{
		1: {3, 2, 0, 0}, 2: {3, 2, 2, 0}, 3: {3, 2, 2, 1}, 4: {3, 2, 0, 1},
		5: {2, 3, 0, 0}, 6: {2, 3, 1, 0}, 7: {2, 3, 1, 2}, 8: {2, 3, 0, 2},
	} {
		got := Orient(src, o)
		if got.Bounds() != image.Rect(0, 0, want.w, want.h) || got.NRGBAAt(want.x, want.y) != red {
			t.Fatalf("orientation %d: bounds %v, red at %d,%d is %v", o, got.Bounds(), want.x, want.y, got.NRGBAAt(want.x, want.y))
		}
	}
}

func decodeOutput(t *testing.T, data []byte) *image.NRGBA {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds() != image.Rect(0, 0, Size, Size) {
		t.Fatal(img.Bounds())
	}
	out := image.NewNRGBA(img.Bounds())
	for y := 0; y < Size; y++ {
		for x := 0; x < Size; x++ {
			out.Set(x, y, img.At(x, y))
		}
	}
	return out
}

func near(a, b color.NRGBA) bool {
	d := func(x, y uint8) bool { return x-y < 12 || y-x < 12 }
	return d(a.R, b.R) && d(a.G, b.G) && d(a.B, b.B) && d(a.A, b.A)
}

func TestMake(t *testing.T) {
	red, blue := color.NRGBA{255, 0, 0, 255}, color.NRGBA{0, 0, 255, 255}
	halves := filled(40, 20, red)
	for y := 0; y < 20; y++ {
		for x := 20; x < 40; x++ {
			halves.Set(x, y, blue)
		}
	}
	var anim bytes.Buffer
	palette := color.Palette{color.NRGBA{0, 255, 0, 255}, color.NRGBA{255, 0, 255, 255}}
	first, second := image.NewPaletted(image.Rect(0, 0, 8, 8), palette), image.NewPaletted(image.Rect(0, 0, 8, 8), palette)
	for i := range second.Pix {
		second.Pix[i] = 1
	}
	if err := gif.EncodeAll(&anim, &gif.GIF{Image: []*image.Paletted{first, second}, Delay: []int{10, 10}}); err != nil {
		t.Fatal(err)
	}
	// Left half red, right half blue: rotating by orientation 6 puts red on top.
	topBottom := exifJPEG(t, halves, 6, false)
	cut := encodePNG(t, filled(64, 64, red))
	var plain bytes.Buffer
	if err := jpeg.Encode(&plain, filled(300, 300, red), nil); err != nil {
		t.Fatal(err)
	}
	firstEnd := 4 + int(binary.BigEndian.Uint16(plain.Bytes()[4:]))
	stray := append(append(append([]byte{}, plain.Bytes()[:firstEnd]...), 0, 0), plain.Bytes()[firstEnd:]...)
	mismatch := append([]byte{0xFF, 0xD8, 0xFF, 0, 0, 8, 0xFF, 0xE1, 0, 17, 0, 0}, 0xFF, 0xC0, 0, 11, 8, 0, 16, 0, 16, 1, 1, 0x11, 0)
	mismatch = append(mismatch, plain.Bytes()[2:]...)
	// The same decoy in front of a real image over the side limit: only the decoder's own image size shows it.
	var wide bytes.Buffer
	if err := jpeg.Encode(&wide, filled(MaxSide+1, 1, red), nil); err != nil {
		t.Fatal(err)
	}
	mismatchWide := append([]byte{0xFF, 0xD8, 0xFF, 0, 0, 8, 0xFF, 0xE1, 0, 17, 0, 0}, 0xFF, 0xC0, 0, 11, 8, 0, 16, 0, 16, 1, 1, 0x11, 0)
	mismatchWide = append(mismatchWide, wide.Bytes()[2:]...)

	for _, tt := range []struct {
		name   string
		data   []byte
		check  func(t *testing.T, img *image.NRGBA)
		reason string
	}{
		{"transparent png keeps alpha", encodePNG(t, filled(10, 10, color.NRGBA{0, 0, 0, 0})), func(t *testing.T, img *image.NRGBA) {
			if img.NRGBAAt(128, 128).A != 0 {
				t.Fatal(img.NRGBAAt(128, 128))
			}
		}, ""},
		{"apng uses the default image", apng(t, encodePNG(t, filled(10, 10, red))), func(t *testing.T, img *image.NRGBA) {
			if !near(img.NRGBAAt(5, 5), red) {
				t.Fatal(img.NRGBAAt(5, 5))
			}
		}, ""},
		{"cmyk jpeg", testdata(t, "video-001.cmyk.jpeg"), func(t *testing.T, img *image.NRGBA) {
			if img.NRGBAAt(128, 128).A != 255 {
				t.Fatal(img.NRGBAAt(128, 128))
			}
		}, ""},
		{"exif orientation 6 rotates before showing", topBottom, func(t *testing.T, img *image.NRGBA) {
			if !near(img.NRGBAAt(128, 20), red) || !near(img.NRGBAAt(128, 235), blue) {
				t.Fatal(img.NRGBAAt(128, 20), img.NRGBAAt(128, 235))
			}
		}, ""},
		{"landscape crops the center", encodePNG(t, halves), func(t *testing.T, img *image.NRGBA) {
			if !near(img.NRGBAAt(20, 128), red) || !near(img.NRGBAAt(235, 128), blue) {
				t.Fatal(img.NRGBAAt(20, 128), img.NRGBAAt(235, 128))
			}
		}, ""},
		{"animated gif uses the first frame", anim.Bytes(), func(t *testing.T, img *image.NRGBA) {
			if !near(img.NRGBAAt(128, 128), color.NRGBA{0, 255, 0, 255}) {
				t.Fatal(img.NRGBAAt(128, 128))
			}
		}, ""},
		{"still lossy webp", testdata(t, "blue-purple-pink.lossy.webp"), nil, ""},
		{"still lossless webp", testdata(t, "blue-purple-pink.lossless.webp"), nil, ""},
		{"still webp with alpha", testdata(t, "yellow_rose.lossy-with-alpha.webp"), func(t *testing.T, img *image.NRGBA) {
			if img.NRGBAAt(0, 0).A == 255 {
				t.Fatal("corner should be transparent", img.NRGBAAt(0, 0))
			}
		}, ""},
		{"one by many", encodePNG(t, filled(1, 300, blue)), func(t *testing.T, img *image.NRGBA) {
			if !near(img.NRGBAAt(0, 0), blue) || !near(img.NRGBAAt(255, 255), blue) {
				t.Fatal(img.NRGBAAt(0, 0))
			}
		}, ""},
		{"jpeg with stray bytes between segments", stray, func(t *testing.T, img *image.NRGBA) {
			if !near(img.NRGBAAt(128, 128), red) {
				t.Fatal(img.NRGBAAt(128, 128))
			}
		}, ""},
		{"decoder's image size differs from the header check's", mismatch, nil, Unreadable},
		{"decoder's own image size is over the side limit", mismatchWide, nil, TooManyPixels},
		{"animated webp", webpVP8X(10, 10, 0x02), nil, Animated},
		{"truncated png", cut[:len(cut)/2], nil, Unreadable},
		{"truncated jpeg", topBottom[:len(topBottom)-40], nil, Unreadable},
		{"30000 square header", pngHeader(30000, 30000), nil, TooManyPixels},
		{"svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), nil, Unsupported},
	} {
		t.Run(tt.name, func(t *testing.T) {
			out, err := Make(tt.data)
			if tt.reason != "" {
				var rejected *Rejected
				if !errors.As(err, &rejected) || rejected.Reason != tt.reason {
					t.Fatalf("got %v, want %s", err, tt.reason)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			img := decodeOutput(t, out)
			if tt.check != nil {
				tt.check(t, img)
			}
		})
	}
}
