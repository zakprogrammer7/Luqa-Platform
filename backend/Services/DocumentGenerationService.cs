using System.Globalization;
using System.Text.RegularExpressions;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Wordprocessing;
using LujProj.Models;

namespace LujProj.Services;

public sealed class DocumentGenerationService(IWebHostEnvironment environment) : IDocumentGenerationService
{
    private const string TemplateRelativePath = "Template/evaluation-template.docx";
    private static readonly Regex PlaceholderPattern = new(@"\{\{\s*(?<name>[^{}]+?)\s*\}\}", RegexOptions.Compiled);

    public async Task<GeneratedDocument> GenerateAsync(
        GenerateEvaluationDocumentRequest request,
        CancellationToken cancellationToken)
    {
        var templatePath = Path.Combine(
            environment.ContentRootPath,
            TemplateRelativePath.Replace('/', Path.DirectorySeparatorChar));
        if (!File.Exists(templatePath))
            throw new FileNotFoundException("The evaluation Word template was not found.");

        using var documentStream = new MemoryStream();
        await using (var templateStream = new FileStream(
            templatePath,
            FileMode.Open,
            FileAccess.Read,
            FileShare.Read,
            bufferSize: 81920,
            useAsync: true))
        {
            await templateStream.CopyToAsync(documentStream, cancellationToken);
        }

        documentStream.Position = 0;
        using (var wordDocument = WordprocessingDocument.Open(documentStream, true))
        {
            var mainPart = wordDocument.MainDocumentPart
                ?? throw new InvalidDataException("The evaluation template is not a valid Word document.");
            var replacements = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["TeacherName"] = request.TeacherName,
                ["Year"] = request.Year,
                ["Doctor"] = request.Doctor,
                ["Teacher_Id"] = request.TeacherId,
                ["Date"] = request.Date!.Value.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture),
            };
            var links = NormalizeLinks(request.Links);
            var seenLink223 = false;

            foreach (var (part, root) in GetWordParts(mainPart))
            {
                foreach (var paragraph in root.Descendants<Paragraph>())
                {
                    // The template repeats Link_2_2_3 on its second row, the learning environment (2.3.2, or 2.3.1).
                    var text = string.Concat(paragraph.Descendants<Text>().Select(item => item.Text));
                    var is223 = text.Contains("Link_2_2_3", StringComparison.Ordinal);
                    var rowLinks = links;
                    if (is223 && seenLink223)
                    {
                        rowLinks = new Dictionary<string, string>(links, StringComparer.Ordinal);
                        rowLinks.Remove("Link_2_2_3");
                        if (links.TryGetValue("Link_2_3_2", out var environmentUrl) ||
                            links.TryGetValue("Link_2_3_1", out environmentUrl))
                            rowLinks["Link_2_2_3"] = environmentUrl;
                    }
                    seenLink223 |= is223;
                    ReplaceParagraphPlaceholders(paragraph, part, replacements, request.MainLink, rowLinks);
                }

                root.Save();
            }
        }

        var safeTeacherName = SanitizeFileName(request.TeacherName);
        return new GeneratedDocument(
            documentStream.ToArray(),
            $"{safeTeacherName}_Evaluation.docx");
    }

    private static IEnumerable<(OpenXmlPart Part, OpenXmlPartRootElement Root)> GetWordParts(MainDocumentPart mainPart)
    {
        if (mainPart.Document is { } document)
            yield return (mainPart, document);

        foreach (var headerPart in mainPart.HeaderParts)
        {
            if (headerPart.Header is { } header)
                yield return (headerPart, header);
        }

        foreach (var footerPart in mainPart.FooterParts)
        {
            if (footerPart.Footer is { } footer)
                yield return (footerPart, footer);
        }
    }

    private static void ReplaceParagraphPlaceholders(
        Paragraph paragraph,
        OpenXmlPart part,
        IReadOnlyDictionary<string, string> replacements,
        string? mainLink,
        IReadOnlyDictionary<string, string> links)
    {
        var paragraphText = string.Concat(paragraph.Descendants<Text>().Select(text => text.Text));
        var matches = PlaceholderPattern.Matches(paragraphText).Cast<Match>().ToArray();

        foreach (var match in matches.Reverse())
        {
            var name = match.Groups["name"].Value.Trim();
            if (replacements.TryGetValue(name, out var replacement))
            {
                ReplaceTextAt(paragraph, match.Index, match.Length, replacement);
                continue;
            }

            string? url = null;
            if (name == "Main_Link")
                url = mainLink;
            else if (name.StartsWith("Link_", StringComparison.Ordinal))
                links.TryGetValue(name, out url);
            else
                throw new InvalidDataException($"The Word template contains an unsupported placeholder: {name}.");

            if (string.IsNullOrWhiteSpace(url))
            {
                ReplaceTextAt(paragraph, match.Index, match.Length, string.Empty);
                continue;
            }

            var validUrl = ValidateWebUrl(url, name);
            ReplaceWithHyperlinkAt(paragraph, part, match.Index, match.Length, validUrl);
        }
    }

    private static Dictionary<string, string> NormalizeLinks(IReadOnlyDictionary<string, string>? links)
    {
        var normalized = new Dictionary<string, string>(StringComparer.Ordinal);
        if (links is null) return normalized;

        foreach (var (marker, url) in links)
        {
            var match = PlaceholderPattern.Match(marker);
            var name = match.Success && match.Index == 0 && match.Length == marker.Length
                ? match.Groups["name"].Value.Trim()
                : marker.Trim();

            if (name.StartsWith("Link_", StringComparison.Ordinal))
                normalized[name] = url;
        }

        return normalized;
    }

    private static void ReplaceTextAt(Paragraph paragraph, int start, int length, string replacement)
    {
        var span = LocateTextSpan(paragraph, start, length);
        var startValue = span.StartText.Text;
        var endValue = span.EndText.Text;

        if (ReferenceEquals(span.StartText, span.EndText))
        {
            SetText(
                span.StartText,
                startValue[..span.StartOffset] + replacement + startValue[span.EndOffset..]);
            return;
        }

        SetText(span.StartText, startValue[..span.StartOffset] + replacement);
        var textNodes = paragraph.Descendants<Text>().ToArray();
        var startIndex = Array.IndexOf(textNodes, span.StartText);
        var endIndex = Array.IndexOf(textNodes, span.EndText);
        for (var index = startIndex + 1; index < endIndex; index++)
            SetText(textNodes[index], string.Empty);
        SetText(span.EndText, endValue[span.EndOffset..]);
    }

    private static void ReplaceWithHyperlinkAt(
        Paragraph paragraph,
        OpenXmlPart part,
        int start,
        int length,
        Uri url)
    {
        var span = LocateTextSpan(paragraph, start, length);
        var hyperlinkRelationship = part.AddHyperlinkRelationship(url, isExternal: true);
        var hyperlink = new Hyperlink(
            new Run(
                new RunProperties(new RunStyle { Val = "Hyperlink" }),
                new Text("الدليل")))
        {
            Id = hyperlinkRelationship.Id,
        };

        if (ReferenceEquals(span.StartRun, span.EndRun))
        {
            SplitRunAroundHyperlink(span, length, hyperlink);
            return;
        }

        SetText(span.StartText, span.StartText.Text[..span.StartOffset]);
        var textNodes = paragraph.Descendants<Text>().ToArray();
        var startIndex = Array.IndexOf(textNodes, span.StartText);
        var endIndex = Array.IndexOf(textNodes, span.EndText);
        for (var index = startIndex + 1; index < endIndex; index++)
            SetText(textNodes[index], string.Empty);
        SetText(span.EndText, span.EndText.Text[span.EndOffset..]);
        span.StartRun.InsertAfterSelf(hyperlink);
    }

    private static void SplitRunAroundHyperlink(TextSpan span, int length, Hyperlink hyperlink)
    {
        var originalRun = span.StartRun;
        var texts = originalRun.Descendants<Text>().ToArray();
        if (originalRun.ChildElements.Any(child => child is not RunProperties && child is not Text))
            throw new InvalidDataException("A link placeholder cannot be split around non-text run content.");

        var localStart = texts.TakeWhile(text => !ReferenceEquals(text, span.StartText))
            .Sum(text => text.Text.Length) + span.StartOffset;
        var fullRunText = string.Concat(texts.Select(text => text.Text));
        var localEnd = localStart + length;
        var prefixRun = CreateRun(fullRunText[..localStart], originalRun.RunProperties);
        var suffixRun = CreateRun(fullRunText[localEnd..], originalRun.RunProperties);

        if (prefixRun is not null) originalRun.InsertBeforeSelf(prefixRun);
        originalRun.InsertAfterSelf(hyperlink);
        if (suffixRun is not null) hyperlink.InsertAfterSelf(suffixRun);
        originalRun.Remove();
    }

    private static Run? CreateRun(string text, RunProperties? properties)
    {
        if (text.Length == 0) return null;

        var run = new Run();
        if (properties is not null)
            run.AppendChild((RunProperties)properties.CloneNode(true));
        run.AppendChild(CreateText(text));
        return run;
    }

    private static TextSpan LocateTextSpan(Paragraph paragraph, int start, int length)
    {
        var textNodes = paragraph.Descendants<Text>().ToArray();
        var end = start + length;
        var position = 0;
        Text? startText = null;
        Text? endText = null;
        var startOffset = 0;
        var endOffset = 0;

        foreach (var text in textNodes)
        {
            var textLength = text.Text.Length;
            var nextPosition = position + textLength;
            if (startText is null && start >= position && start < nextPosition)
            {
                startText = text;
                startOffset = start - position;
            }
            if (endText is null && end > position && end <= nextPosition)
            {
                endText = text;
                endOffset = end - position;
            }
            position = nextPosition;
        }

        if (startText?.Parent is not Run startRun || endText?.Parent is not Run endRun)
            throw new InvalidDataException("A Word placeholder could not be located in a text run.");

        return new TextSpan(startText, endText!, startRun, endRun, startOffset, endOffset);
    }

    private static Uri ValidateWebUrl(string value, string placeholder)
    {
        if (Uri.TryCreate(value, UriKind.Absolute, out var url) &&
            (url.Scheme == Uri.UriSchemeHttps || url.Scheme == Uri.UriSchemeHttp))
            return url;

        throw new ArgumentException($"The URL for {placeholder} must be an absolute HTTP or HTTPS address.");
    }

    private static string SanitizeFileName(string value)
    {
        var invalidCharacters = Path.GetInvalidFileNameChars()
            .Concat("<>:\"/\\|?*".ToCharArray())
            .ToHashSet();
        var safeName = new string(value.Trim().Select(character =>
            invalidCharacters.Contains(character) || char.IsControl(character) ? '_' : character).ToArray())
            .Trim()
            .TrimEnd('.');

        return string.IsNullOrWhiteSpace(safeName) ? "Teacher" : safeName;
    }

    private static void SetText(Text text, string value)
    {
        text.Text = value;
        if (value.Length > 0 && (char.IsWhiteSpace(value[0]) || char.IsWhiteSpace(value[^1])))
            text.Space = SpaceProcessingModeValues.Preserve;
    }

    private static Text CreateText(string value)
    {
        var text = new Text(value);
        if (char.IsWhiteSpace(value[0]) || char.IsWhiteSpace(value[^1]))
            text.Space = SpaceProcessingModeValues.Preserve;
        return text;
    }

    private sealed record TextSpan(
        Text StartText,
        Text EndText,
        Run StartRun,
        Run EndRun,
        int StartOffset,
        int EndOffset);
}
