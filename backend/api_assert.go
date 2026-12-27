package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

type APICheck struct {
	Text   string `json:"text"`
	Passed bool   `json:"passed"`
	Error  string `json:"error"`
}

// Field selection is deliberately not an expression language.
var apiPathPattern = regexp.MustCompile(`^(?:\$\.)?(?:[^.\[\]\s$]+|\$?\[[0-9]+\])(?:\.[^.\[\]\s$]+|\[[0-9]+\])*$`)
var apiPathSegment = regexp.MustCompile(`[^.\[\]]+|\[[0-9]+\]`)

func lookupJSON(root any, path string) (any, bool) {
	if path == "$" {
		return root, true
	}
	path = strings.TrimPrefix(strings.TrimPrefix(path, "$"), ".")
	for _, token := range apiPathSegment.FindAllString(path, -1) {
		if token[0] == '[' {
			i, err := strconv.Atoi(token[1 : len(token)-1])
			list, ok := root.([]any)
			if err != nil || !ok || i >= len(list) {
				return nil, false
			}
			root = list[i]
		} else {
			obj, ok := root.(map[string]any)
			if !ok {
				return nil, false
			}
			root, ok = obj[token]
			if !ok {
				return nil, false
			}
		}
	}
	return root, true
}

func (a APIAssertion) validate() error {
	switch a.Kind {
	case "status":
		for _, code := range strings.Split(a.Value, ",") {
			code = strings.TrimSpace(code)
			n, err := strconv.Atoi(code)
			if !strings.EqualFold(code, "2xx") && (err != nil || n < 100 || n > 599 || len(code) != 3) {
				return errors.New("请填写状态码或 2xx，多个状态码使用逗号分隔")
			}
		}
	case "time":
		ms, err := strconv.Atoi(a.Value)
		if err != nil || ms <= 0 {
			return errors.New("请填写正整数毫秒值")
		}
	case "exists", "equals":
		if a.Path != "$" && !apiPathPattern.MatchString(a.Path) {
			return errors.New("请填写字段路径，如 data.list[0].id")
		}
		if a.Kind == "equals" && strings.TrimSpace(a.Value) == "" {
			return errors.New("请填写预期值")
		}
	default:
		return errors.New("未知的断言类型")
	}
	return nil
}

func decodeAPIJSON(b []byte) (any, bool) {
	if !json.Valid(b) {
		return nil, false
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var val any
	err := dec.Decode(&val)
	return val, err == nil
}

// Compare the coefficient and decimal exponent, preserving every digit of
// large IDs and treating 1.0, 1e0 and 1 as the same JSON number. Do not
// allocate a huge power of ten for a response with a large exponent.
func decimalParts(n json.Number) (string, int64) {
	raw := n.String()
	base, power, exp := strings.Cut(strings.ToLower(raw), "e")
	var scale int64
	if exp {
		parsed, err := strconv.ParseInt(power, 10, 32)
		if err != nil {
			return raw, 0
		}
		scale = parsed
	}
	whole, fraction, _ := strings.Cut(base, ".")
	whole, negative := strings.CutPrefix(whole, "-")
	digits := strings.TrimLeft(whole+fraction, "0")
	if digits == "" {
		return "0", 0
	}
	coefficient := strings.TrimRight(digits, "0")
	scale += int64(len(digits) - len(coefficient) - len(fraction))
	if negative {
		coefficient = "-" + coefficient
	}
	return coefficient, scale
}
func sameJSON(a, b any) bool {
	switch x := a.(type) {
	case json.Number:
		y, ok := b.(json.Number)
		if !ok {
			return false
		}
		if x == y {
			return true
		}
		c1, p1 := decimalParts(x)
		c2, p2 := decimalParts(y)
		return c1 == c2 && p1 == p2
	case map[string]any:
		y, ok := b.(map[string]any)
		return ok && maps.EqualFunc(x, y, sameJSON)
	case []any:
		y, ok := b.([]any)
		return ok && slices.EqualFunc(x, y, sameJSON)
	default:
		return a == b
	}
}

// Assertions may inspect the original response, but report only the field
// name and outcome. Expected and actual business values never become steps.
func evaluateAPI(checks []APIAssertion, data []byte, stats APIStats) ([]APICheck, string) {
	if !slices.ContainsFunc(checks, func(a APIAssertion) bool { return a.Kind == "status" }) || !slices.ContainsFunc(checks, func(a APIAssertion) bool { return !a.Disabled }) {
		checks = append([]APIAssertion{{Kind: "status", Value: "2xx"}}, checks...)
	}
	var out []APICheck
	var root any
	var parsed, valid bool
	failure := ""
	for _, a := range checks {
		if a.Disabled {
			continue
		}
		var check APICheck
		switch a.Kind {
		case "status":
			check.Text = "HTTP 状态码 · " + a.Value
			for _, code := range strings.Split(a.Value, ",") {
				code = strings.TrimSpace(code)
				if code == strconv.Itoa(stats.Status) || strings.EqualFold(code, "2xx") && stats.Status/100 == 2 {
					check.Passed = true
					break
				}
			}
			if !check.Passed {
				check.Error = fmt.Sprintf("实际返回 HTTP %d", stats.Status)
				failure = "HTTP 状态"
				if stats.Status == 401 || stats.Status == 403 {
					failure = "接口认证"
				}
			}
		case "time":
			limit, _ := strconv.ParseInt(a.Value, 10, 64)
			check.Text = fmt.Sprintf("响应耗时 < %d ms", limit)
			check.Passed = stats.Elapsed < limit
			if !check.Passed {
				check.Error = fmt.Sprintf("实际耗时 %d ms", stats.Elapsed)
			}
		case "exists", "equals":
			if !parsed {
				root, valid = decodeAPIJSON(data)
				parsed = true
			}
			check.Text = "字段存在 · " + label(a.Path)
			if a.Kind == "equals" {
				check.Text = "字段值相等 · " + label(a.Path)
			}
			value, exists := lookupJSON(root, a.Path)
			switch {
			case !valid:
				check.Error = "响应不是有效 JSON"
			case !exists:
				check.Error = "未找到字段"
			case a.Kind == "exists":
				check.Passed = true
			default:
				expected, ok := decodeAPIJSON([]byte(a.Value))
				if !ok {
					expected = a.Value
				}
				check.Passed = sameJSON(value, expected)
				if !check.Passed {
					check.Error = "字段的值或类型与预期不符"
				}
			}
		}
		if !check.Passed && failure == "" {
			failure = "接口断言"
		}
		out = append(out, check)
	}
	return out, failure
}
