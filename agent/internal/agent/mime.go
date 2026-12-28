package agent

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"mime"
	"net/mail"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	dkim "github.com/toorop/go-dkim"
)

type EmailAddress struct {
	Address string `json:"address"`
	Name    string `json:"name"`
}

type OutboundAttachment struct {
	Filename    string `json:"filename"`
	Content     string `json:"content"`
	ContentType string `json:"contentType"`
	ContentID   string `json:"contentId"`
}

type OutboundMessage struct {
	From           EmailAddress         `json:"from"`
	To             []EmailAddress       `json:"to"`
	Cc             []EmailAddress       `json:"cc"`
	Bcc            []EmailAddress       `json:"bcc"`
	ReplyTo        []EmailAddress       `json:"replyTo"`
	Subject        string               `json:"subject"`
	HTML           string               `json:"html"`
	Text           string               `json:"text"`
	Headers        map[string]string    `json:"headers"`
	Attachments    []OutboundAttachment `json:"attachments"`
	IdempotencyKey string               `json:"idempotencyKey"`
}

const maxAttachments = 100

var headerKeyPattern = regexp.MustCompile("^[A-Za-z0-9!#$%&'*+.^_`|~-]+$")

func cleanHeaderValue(value string) string {
	return strings.TrimSpace(strings.NewReplacer("\r", " ", "\n", " ", "\x00", "").Replace(value))
}

func encodeHeaderValue(value string) string {
	value = cleanHeaderValue(value)
	if utf8.ValidString(value) && !isASCII(value) {
		return mime.QEncoding.Encode("utf-8", value)
	}
	return value
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] > 127 {
			return false
		}
	}
	return true
}

// parseStrictAddress 严格解析邮箱地址，拒绝 CRLF 注入、畸形回退字符串与非法域名。
func parseStrictAddress(raw string) (string, string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, "\r\n\x00") {
		return "", "", errors.New("邮箱地址为空或包含换行控制符")
	}
	parsed, err := mail.ParseAddress(trimmed)
	if err != nil || parsed == nil {
		return "", "", fmt.Errorf("邮箱地址不合法: %s", cleanLogField(trimmed, 80))
	}
	addr := strings.ToLower(strings.TrimSpace(parsed.Address))
	at := strings.LastIndex(addr, "@")
	if at <= 0 || at == len(addr)-1 || strings.ContainsAny(addr, "<> \t") {
		return "", "", fmt.Errorf("邮箱地址不合法: %s", cleanLogField(trimmed, 80))
	}
	domain := NormalizeHostname(addr[at+1:])
	if !ValidHostname(domain) {
		return "", "", fmt.Errorf("邮箱域名格式不正确: %s", cleanLogField(domain, 80))
	}
	return addr, domain, nil
}

func formatMailbox(addr EmailAddress) string {
	email := cleanHeaderValue(addr.Address)
	name := cleanHeaderValue(addr.Name)
	if name == "" {
		return email
	}
	if !isASCII(name) {
		return mime.QEncoding.Encode("utf-8", name) + " <" + email + ">"
	}
	quoted := `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(name) + `"`
	return quoted + " <" + email + ">"
}

func formatMailboxList(list []EmailAddress) string {
	parts := make([]string, 0, len(list))
	for _, item := range list {
		if strings.TrimSpace(item.Address) != "" {
			parts = append(parts, formatMailbox(item))
		}
	}
	return strings.Join(parts, ", ")
}

func wrapBase64(encoded string) string {
	var b strings.Builder
	for len(encoded) > 76 {
		b.WriteString(encoded[:76])
		b.WriteString("\r\n")
		encoded = encoded[76:]
	}
	b.WriteString(encoded)
	return b.String()
}

func b64Body(s string) string {
	return wrapBase64(base64.StdEncoding.EncodeToString([]byte(s)))
}

func findHeader(headers map[string]string, target string) string {
	for k, v := range headers {
		if strings.EqualFold(k, target) {
			return cleanHeaderValue(v)
		}
	}
	return ""
}

func bareAddress(raw string) string {
	addr, err := mail.ParseAddress(strings.TrimSpace(raw))
	if err != nil {
		return strings.ToLower(cleanHeaderValue(raw))
	}
	return strings.ToLower(addr.Address)
}

func addressDomain(raw string) string {
	bare := bareAddress(raw)
	idx := strings.LastIndex(bare, "@")
	if idx < 0 {
		return ""
	}
	return NormalizeHostname(bare[idx+1:])
}

func writeAttachmentPart(buf *bytes.Buffer, boundary string, att OutboundAttachment, inline bool) error {
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(att.Content))
	if err != nil {
		return fmt.Errorf("附件 %s base64 解码失败: %w", cleanLogField(att.Filename, 100), err)
	}
	mimeType := cleanHeaderValue(att.ContentType)
	if _, _, err := mime.ParseMediaType(mimeType); err != nil {
		mimeType = "application/octet-stream"
	}
	filename := cleanHeaderValue(att.Filename)
	if filename == "" {
		filename = "attachment"
	}
	filenameParam := mime.QEncoding.Encode("utf-8", filename)
	if isASCII(filename) {
		filenameParam = `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(filename) + `"`
	}
	disposition := "attachment"
	if inline {
		disposition = "inline"
	}
	buf.WriteString("--" + boundary + "\r\n")
	buf.WriteString("Content-Type: " + mimeType + "\r\n")
	buf.WriteString("Content-Transfer-Encoding: base64\r\n")
	buf.WriteString("Content-Disposition: " + disposition + "; filename=" + filenameParam + "\r\n")
	if cid := cleanHeaderValue(att.ContentID); cid != "" {
		cid = strings.Trim(cid, "<>")
		if cid != "" {
			buf.WriteString("Content-ID: <" + cid + ">\r\n")
		}
	}
	buf.WriteString("\r\n" + wrapBase64(base64.StdEncoding.EncodeToString(decoded)) + "\r\n\r\n")
	return nil
}

func validateAndNormalizeHeaders(msg *OutboundMessage) error {
	for _, item := range msg.To {
		if strings.TrimSpace(item.Address) != "" {
			if _, _, err := parseStrictAddress(item.Address); err != nil {
				return err
			}
		}
	}
	for _, item := range msg.Cc {
		if strings.TrimSpace(item.Address) != "" {
			if _, _, err := parseStrictAddress(item.Address); err != nil {
				return err
			}
		}
	}
	for _, item := range msg.Bcc {
		if strings.TrimSpace(item.Address) != "" {
			if _, _, err := parseStrictAddress(item.Address); err != nil {
				return err
			}
		}
	}
	for _, item := range msg.ReplyTo {
		if strings.TrimSpace(item.Address) != "" {
			if _, _, err := parseStrictAddress(item.Address); err != nil {
				return err
			}
		}
	}
	for k := range msg.Headers {
		trimmed := strings.TrimSpace(k)
		if trimmed == "" {
			continue
		}
		if !headerKeyPattern.MatchString(trimmed) {
			return fmt.Errorf("非法的邮件头名称: %s", cleanLogField(k, 64))
		}
	}
	return nil
}

func buildAndSignMIME(msg OutboundMessage, providerMessageID string, privPEM []byte) ([]byte, error) {
	fromAddr, fromDomain, err := parseStrictAddress(msg.From.Address)
	if err != nil {
		return nil, err
	}
	msg.From.Address = fromAddr
	if err := validateAndNormalizeHeaders(&msg); err != nil {
		return nil, err
	}
	if len(msg.Attachments) > maxAttachments {
		return nil, fmt.Errorf("附件数量超过上限 %d", maxAttachments)
	}
	if strings.TrimSpace(msg.IdempotencyKey) == "" {
		return nil, errors.New("idempotencyKey 不能为空")
	}

	toHeader := formatMailboxList(msg.To)
	ccHeader := formatMailboxList(msg.Cc)
	bccCount := 0
	for _, item := range msg.Bcc {
		if strings.TrimSpace(item.Address) != "" {
			bccCount++
		}
	}
	if toHeader == "" && ccHeader == "" && bccCount == 0 {
		return nil, errors.New("至少需要一个收件人")
	}

	messageID := findHeader(msg.Headers, "Message-ID")
	if messageID == "" {
		messageID = "<" + providerMessageID + "@" + fromDomain + ">"
	} else if !strings.HasPrefix(messageID, "<") {
		messageID = "<" + messageID + ">"
	}

	// 先拼正文部分（text + html 或单一正文）
	var inner bytes.Buffer
	altBoundary := "alt-" + providerMessageID
	if msg.HTML != "" && msg.Text != "" {
		inner.WriteString("Content-Type: multipart/alternative; boundary=\"" + altBoundary + "\"\r\n\r\n")
		inner.WriteString("--" + altBoundary + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Body(msg.Text) + "\r\n\r\n")
		inner.WriteString("--" + altBoundary + "\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Body(msg.HTML) + "\r\n\r\n")
		inner.WriteString("--" + altBoundary + "--\r\n")
	} else if msg.HTML != "" {
		inner.WriteString("Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Body(msg.HTML) + "\r\n")
	} else {
		inner.WriteString("Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Body(msg.Text) + "\r\n")
	}

	// 区分 inline（带 Content-ID 且配合 HTML）与普通附件：inline 放 multipart/related，普通附件放 multipart/mixed
	var inlineAtts, normalAtts []OutboundAttachment
	for _, att := range msg.Attachments {
		if msg.HTML != "" && strings.TrimSpace(att.ContentID) != "" {
			inlineAtts = append(inlineAtts, att)
		} else {
			normalAtts = append(normalAtts, att)
		}
	}

	var body bytes.Buffer
	if len(inlineAtts) > 0 {
		relBoundary := "rel-" + providerMessageID
		var related bytes.Buffer
		related.WriteString("Content-Type: multipart/related; boundary=\"" + relBoundary + "\"\r\n\r\n--" + relBoundary + "\r\n")
		related.Write(inner.Bytes())
		related.WriteString("\r\n")
		for _, att := range inlineAtts {
			if err := writeAttachmentPart(&related, relBoundary, att, true); err != nil {
				return nil, err
			}
		}
		related.WriteString("--" + relBoundary + "--\r\n")
		inner = related
	}

	if len(normalAtts) > 0 {
		mixBoundary := "mix-" + providerMessageID
		body.WriteString("Content-Type: multipart/mixed; boundary=\"" + mixBoundary + "\"\r\n\r\n")
		body.WriteString("--" + mixBoundary + "\r\n")
		body.Write(inner.Bytes())
		body.WriteString("\r\n")
		for _, att := range normalAtts {
			if err := writeAttachmentPart(&body, mixBoundary, att, false); err != nil {
				return nil, err
			}
		}
		body.WriteString("--" + mixBoundary + "--\r\n")
	} else {
		body.Write(inner.Bytes())
	}

	// 顶层头（不允许自定义头覆盖传输关键头）
	var out bytes.Buffer
	writeHeader := func(k, v string) {
		if v == "" {
			return
		}
		out.WriteString(k + ": " + v + "\r\n")
	}
	writeHeader("From", formatMailbox(msg.From))
	writeHeader("To", toHeader)
	writeHeader("Cc", ccHeader)
	writeHeader("Reply-To", formatMailboxList(msg.ReplyTo))
	writeHeader("Subject", encodeHeaderValue(msg.Subject))
	writeHeader("Date", time.Now().UTC().Format(time.RFC1123Z))
	writeHeader("Message-ID", messageID)

	skip := map[string]bool{
		"from": true, "to": true, "cc": true, "bcc": true, "reply-to": true,
		"subject": true, "date": true, "message-id": true, "mime-version": true,
		"content-type": true, "content-transfer-encoding": true,
		"dkim-signature": true, "return-path": true,
	}
	customKeys := make([]string, 0, len(msg.Headers))
	for k := range msg.Headers {
		customKeys = append(customKeys, k)
	}
	sort.Strings(customKeys)
	for _, k := range customKeys {
		trimmedKey := strings.TrimSpace(k)
		lk := strings.ToLower(trimmedKey)
		if skip[lk] || trimmedKey == "" {
			continue
		}
		writeHeader(trimmedKey, cleanHeaderValue(msg.Headers[k]))
	}
	writeHeader("MIME-Version", "1.0")

	// body 以顶层 Content-Type 头开始（body 内部空行之前都属于顶层 header 区）
	raw := append(out.Bytes(), body.Bytes()...)

	opts := dkim.NewSigOptions()
	opts.PrivateKey = privPEM
	opts.Domain = fromDomain
	opts.Selector = DKIMSelector
	opts.Canonicalization = "relaxed/relaxed"
	opts.Algo = "rsa-sha256"
	opts.Headers = []string{"from", "to", "subject", "date", "message-id", "mime-version", "content-type"}
	opts.AddSignatureTimestamp = true
	if err := dkim.Sign(&raw, opts); err != nil {
		return nil, fmt.Errorf("DKIM 签名失败: %w", err)
	}
	return raw, nil
}
