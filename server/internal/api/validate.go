package api

import (
	"net/http"
	"net/mail"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// validator collects field errors so the client can show them all at once.
type validator struct{ errs []FieldError }

func (v *validator) check(ok bool, field, message string) {
	if !ok && !v.has(field) {
		v.errs = append(v.errs, FieldError{field, message})
	}
}

func (v *validator) has(field string) bool {
	return slices.ContainsFunc(v.errs, func(e FieldError) bool { return e.Field == field })
}

func (v *validator) required(value, field, label string, max int) {
	v.check(value != "", field, label+" is required")
	v.maxLen(value, field, label, max)
}

func (v *validator) maxLen(value, field, label string, max int) {
	v.check(utf8.RuneCountInString(value) <= max, field, label+" is too long")
}

func (v *validator) err() error {
	if len(v.errs) == 0 {
		return nil
	}
	return &Error{Status: http.StatusBadRequest, Code: "VALIDATION_ERROR",
		Message: "Please correct the highlighted fields", Details: v.errs}
}

var phoneRe = regexp.MustCompile(`^\+?[0-9][0-9 \-]{5,18}$`)

func validEmail(s string) bool {
	a, err := mail.ParseAddress(s)
	return err == nil && a.Address == s && strings.Contains(s[strings.LastIndex(s, "@"):], ".")
}

func validPhone(s string) bool { return phoneRe.MatchString(s) }

// parseDate accepts YYYY-MM-DD.
func parseDate(s string) (time.Time, bool) {
	t, err := time.Parse(time.DateOnly, s)
	return t, err == nil
}

// optional trims a string and returns nil when it is empty (stored as NULL).
func optional(s string) *string {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return &s
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
