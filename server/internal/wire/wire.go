// Package wire sends protobuf messages over a WebSocket.
package wire

import (
	"context"
	"errors"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"
)

// VisitorHeader names a visitor to the match server without giving away their
// address. Only the gateway sets it.
const VisitorHeader = "X-Visitor"

// ErrNotBinary means the other side sent text.
var ErrNotBinary = errors.New("message is not binary")

// Read waits up to patience for the next message. After an error the
// connection cannot be used again.
func Read(ctx context.Context, c *websocket.Conn, patience time.Duration, m proto.Message) error {
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	kind, data, err := c.Read(ctx)
	if err != nil {
		return err
	}
	if kind != websocket.MessageBinary {
		return ErrNotBinary
	}
	// Fields that nobody knows are dropped, so they cannot be passed on.
	return proto.UnmarshalOptions{DiscardUnknown: true}.Unmarshal(data, m)
}

// Write sends one message and gives up after patience.
func Write(ctx context.Context, c *websocket.Conn, patience time.Duration, m proto.Message) error {
	data, err := proto.Marshal(m)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	return c.Write(ctx, websocket.MessageBinary, data)
}
