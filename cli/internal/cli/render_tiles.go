package cli

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"io"
	"os"
	"path/filepath"
)

type checkTile struct {
	Path   string `json:"path"`
	X      int64  `json:"x"`
	Y      int64  `json:"y"`
	Width  int64  `json:"width"`
	Height int64  `json:"height"`
}

func checkNumber(obj map[string]any, key string) int64 {
	n, ok := obj[key].(json.Number)
	if !ok {
		return -1
	}
	v, ok := jsonInt(n)
	if !ok {
		return -1
	}
	return v
}

func (c checkClient) writeTiles(base, target, id string, image map[string]any) ([]checkTile, *Error) {
	var tiles []checkTile
	w, h := checkNumber(image, "width"), checkNumber(image, "height")
	e := withRenderDir(base, func(dir string) *Error {
		var area int64
		for i, raw := range image["parts"].([]any) {
			p := raw.(map[string]any)
			tile := checkTile{Path: filepath.Join(dir, renderOutputName(target, i+1)), X: checkNumber(p, "x"), Y: checkNumber(p, "y"), Width: checkNumber(p, "width"), Height: checkNumber(p, "height")}
			if tile.X < 0 || tile.Y < 0 || tile.X > w-tile.Width || tile.Y > h-tile.Height {
				return internal(errors.New("Doan sent a tile outside the rendered image"))
			}
			for _, other := range tiles {
				if tile.X < other.X+other.Width && other.X < tile.X+tile.Width && tile.Y < other.Y+other.Height && other.Y < tile.Y+tile.Height {
					return internal(errors.New("Doan sent overlapping tiles"))
				}
			}
			size := checkNumber(p, "bytes")
			if e := c.readTile(id, i, tile, size); e != nil {
				return e
			}
			tiles = append(tiles, tile)
			area += tile.Width * tile.Height
		}
		if area != w*h {
			return internal(errors.New("Doan sent tiles that do not cover the image"))
		}
		return nil
	})
	return tiles, e
}

func (c checkClient) readTile(id string, index int, tile checkTile, size int64) (failure *Error) {
	file, err := os.OpenFile(tile.Path, os.O_RDWR|os.O_CREATE|os.O_EXCL|syscallNoFollow, 0600)
	if err != nil {
		return renderOutputError(err)
	}
	defer func() {
		if err := file.Close(); err != nil && failure == nil {
			failure = renderOutputError(err)
		}
	}()
	for offset := int64(0); offset < size; {
		req := map[string]any{"v": c.v, "op": "read", "requestId": id, "part": index, "offset": offset}
		reply, e := c.ask(req, "read", c.ctx.Now().Add(activeTimeout))
		if e != nil {
			return e
		}
		if checkNumber(reply, "part") != int64(index) || checkNumber(reply, "offset") != offset {
			return internal(errors.New("Doan sent a different PNG part or offset"))
		}
		data, err := base64.StdEncoding.DecodeString(reply["data"].(string))
		if err != nil || int64(len(data)) != min(renderChunk, size-offset) {
			return internal(fmt.Errorf("Doan sent an invalid PNG chunk at offset %d", offset))
		}
		if _, err = file.Write(data); err != nil {
			return renderOutputError(err)
		}
		offset += int64(len(data))
	}
	if err := checkPNGReader(file, int(tile.Width), int(tile.Height)); err != nil {
		return internal(err)
	}
	return nil
}

func checkPNGReader(reader io.ReadSeeker, w, h int) error {
	if _, e := reader.Seek(0, io.SeekStart); e != nil {
		return e
	}
	cfg, e := png.DecodeConfig(reader)
	if e != nil {
		return e
	}
	if cfg.Width != w || cfg.Height != h {
		return errors.New("PNG dimensions differ from the tile")
	}
	if _, e := reader.Seek(0, io.SeekStart); e != nil {
		return e
	}
	_, e = png.Decode(reader)
	return e
}
