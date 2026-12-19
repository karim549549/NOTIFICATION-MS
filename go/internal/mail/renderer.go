// Package mail renders the HTML emails and sends them over SMTP.
package mail

import (
	"bytes"
	"embed"
	"fmt"
	"html/template"
	"io/fs"
	"strings"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

//go:embed templates/*.html
var templateFiles embed.FS

// Renderer holds every template, parsed once at startup so a broken template
// stops the service from starting instead of failing a send.
type Renderer struct {
	templates map[string]*template.Template
}

type layoutData struct {
	Body      template.HTML
	Direction string
	Language  string
}

func NewRenderer() (*Renderer, error) {
	entries, err := fs.ReadDir(templateFiles, "templates")
	if err != nil {
		return nil, err
	}
	renderer := &Renderer{templates: map[string]*template.Template{}}
	for _, entry := range entries {
		content, err := templateFiles.ReadFile("templates/" + entry.Name())
		if err != nil {
			return nil, err
		}
		name := strings.TrimSuffix(entry.Name(), ".html")
		// A missing value must fail the send instead of mailing a blank.
		parsed, err := template.New(name).Option("missingkey=error").Parse(string(content))
		if err != nil {
			return nil, fmt.Errorf("parse template %s: %w", name, err)
		}
		renderer.templates[name] = parsed
	}
	return renderer, nil
}

// Render fills the template called name in the given locale, and puts the
// result inside the layout. A localized file such as order-confirmed.ar.html
// is used when it exists, and order-confirmed.html otherwise.
//
// Values are HTML-escaped by html/template.
func (r *Renderer) Render(name, locale string, data map[string]any) (string, error) {
	page, err := r.lookup(name, locale)
	if err != nil {
		return "", err
	}
	layout, err := r.lookup("layout", locale)
	if err != nil {
		return "", err
	}

	var body bytes.Buffer
	if err := page.Execute(&body, data); err != nil {
		return "", fmt.Errorf("template %s could not be rendered: %w", name, err)
	}

	direction := "ltr"
	language := locale
	if locale == contracts.LocaleArabic {
		direction = "rtl"
	}
	if language == "" {
		language = contracts.LocaleEnglish
	}

	var document bytes.Buffer
	err = layout.Execute(&document, layoutData{Body: template.HTML(body.String()), Direction: direction, Language: language})
	if err != nil {
		return "", fmt.Errorf("layout could not be rendered: %w", err)
	}
	return document.String(), nil
}

func (r *Renderer) lookup(name, locale string) (*template.Template, error) {
	if localized, ok := r.templates[name+"."+locale]; ok {
		return localized, nil
	}
	if found, ok := r.templates[name]; ok {
		return found, nil
	}
	return nil, fmt.Errorf("template %s does not exist", name)
}
