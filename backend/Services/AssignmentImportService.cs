using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using DocumentFormat.OpenXml.Packaging;
using LujProj.Data;
using LujProj.Models;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Services;

public sealed class AssignmentImportService(
    IConfiguration configuration,
    IHttpClientFactory httpClientFactory,
    LujProjDbContext db)
{
    private const string MoodleHost = "learn.eqrta.edu.jo";
    private const string GraphBaseUrl = "https://graph.microsoft.com/v1.0";
    private const int MaximumFolderDepth = 5;
    private const int MaximumDocumentSize = 15 * 1024 * 1024;
    private static readonly string[] CourseIds = ["4287", "4289"];
    private static readonly HashSet<string> CriterionCodes =
    [
        "1.1.1", "1.1.2", "1.1.3", "1.1.4", "1.1.5", "1.2.1", "1.2.2", "1.2.3",
        "1.3.1", "1.3.2", "1.3.3", "1.4.1", "1.4.2", "1.4.3",
        "2.1.1", "2.1.2", "2.1.3", "2.2.1", "2.2.2", "2.2.3", "2.2.4", "2.2.5",
        "2.2.6", "2.3.1", "2.3.2", "2.4.1", "2.4.2", "2.4.3",
        "3.1.1", "3.1.2", "3.1.3", "3.1.4", "3.1.5", "3.1.6",
        "3.2.1", "3.2.2", "3.2.3", "3.2.4"
    ];
    private static readonly Regex CriterionCodePattern = new(
        @"(?<![\d.])[1-3]\.\d{1,2}\.\d{1,2}(?![\d.])",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public async Task<AssignmentImportResult> ImportAsync(int studentId, CancellationToken cancellationToken)
    {
        var student = await db.Students.AsNoTracking()
            .FirstOrDefaultAsync(item => item.Id == studentId, cancellationToken);
        if (student is null)
            throw new AssignmentImportException("The selected student does not exist.", StatusCodes.Status404NotFound);
        if (string.IsNullOrWhiteSpace(student.FilesFolderUrl))
            throw new AssignmentImportException("Add the student's OneDrive main folder URL before importing assignments.");

        var moodleToken = RequiredSetting("AssignmentImport:MoodleToken");
        var tenantId = RequiredSetting("AssignmentImport:MicrosoftTenantId");
        var clientId = RequiredSetting("AssignmentImport:MicrosoftClientId");
        var clientSecret = RequiredSetting("AssignmentImport:MicrosoftClientSecret");

        using var httpClient = httpClientFactory.CreateClient();
        var graphToken = await GetGraphTokenAsync(httpClient, tenantId, clientId, clientSecret, cancellationToken);
        var rootFolder = await ResolveSharedFolderAsync(httpClient, graphToken, student.FilesFolderUrl, cancellationToken);
        var criterionFolders = await FindCriterionFoldersAsync(httpClient, graphToken, rootFolder, cancellationToken);
        var moodleFiles = await GetMoodleWordFilesAsync(httpClient, moodleToken, cancellationToken);
        var items = new List<AssignmentImportItem>();
        var uploadedFiles = new List<StudentFileResponse>();

        foreach (var moodleFile in moodleFiles)
        {
            cancellationToken.ThrowIfCancellationRequested();
            byte[] content;
            try
            {
                content = await DownloadMoodleFileAsync(httpClient, moodleToken, moodleFile, cancellationToken);
            }
            catch (AssignmentImportException exception)
            {
                items.Add(new AssignmentImportItem(moodleFile.Name, "skipped", null, exception.Message));
                continue;
            }

            var criterionCode = FindCriterionCode(ReadWordText(content));
            if (criterionCode is null)
            {
                items.Add(new AssignmentImportItem(
                    moodleFile.Name, "skipped", null,
                    "The document does not contain exactly one recognized criterion code."));
                continue;
            }

            if (!criterionFolders.TryGetValue(criterionCode, out var matchingFolders) || matchingFolders.Count != 1)
            {
                items.Add(new AssignmentImportItem(
                    moodleFile.Name, "skipped", criterionCode,
                    matchingFolders is { Count: > 1 }
                        ? "More than one matching criterion folder was found."
                        : "No matching criterion folder was found under the student's OneDrive folder."));
                continue;
            }

            var targetFolder = matchingFolders[0];
            var existingNames = await GetChildFileNamesAsync(
                httpClient, graphToken, rootFolder.DriveId, targetFolder.Id, cancellationToken);
            if (existingNames.Contains(moodleFile.Name))
            {
                items.Add(new AssignmentImportItem(
                    moodleFile.Name, "skipped", criterionCode, "A file with this name already exists in the criterion folder."));
                continue;
            }

            var uploaded = await UploadToOneDriveAsync(
                httpClient, graphToken, rootFolder.DriveId, targetFolder.Id, moodleFile.Name, content, cancellationToken);
            var savedFile = new StudentFile
            {
                StudentId = studentId,
                FolderUrl = targetFolder.WebUrl ?? student.FilesFolderUrl,
                DriveUrl = uploaded.WebUrl,
                Name = moodleFile.Name
            };
            db.Files.Add(savedFile);
            await db.SaveChangesAsync(cancellationToken);

            uploadedFiles.Add(StudentFileResponse.From(savedFile));
            items.Add(new AssignmentImportItem(moodleFile.Name, "uploaded", criterionCode, null));
        }

        return new AssignmentImportResult(uploadedFiles.Count, items, uploadedFiles);
    }

    private async Task<string> GetGraphTokenAsync(
        HttpClient httpClient,
        string tenantId,
        string clientId,
        string clientSecret,
        CancellationToken cancellationToken)
    {
        var tokenUrl = $"https://login.microsoftonline.com/{Uri.EscapeDataString(tenantId)}/oauth2/v2.0/token";
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["client_id"] = clientId,
            ["client_secret"] = clientSecret,
            ["scope"] = "https://graph.microsoft.com/.default",
            ["grant_type"] = "client_credentials"
        });
        using var response = await httpClient.PostAsync(tokenUrl, content, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new AssignmentImportException($"Microsoft authentication failed (HTTP {(int)response.StatusCode}).");

        using var document = await JsonDocument.ParseAsync(
            await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
        return document.RootElement.TryGetProperty("access_token", out var token) && token.GetString() is { Length: > 0 } value
            ? value
            : throw new AssignmentImportException("Microsoft authentication did not return an access token.");
    }

    private async Task<OneDriveFolder> ResolveSharedFolderAsync(
        HttpClient httpClient,
        string graphToken,
        string folderUrl,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(folderUrl, UriKind.Absolute, out var sharedUrl) ||
            sharedUrl.Scheme != Uri.UriSchemeHttps)
            throw new AssignmentImportException("The student's OneDrive folder URL must be an HTTPS sharing link.");

        var shareId = "u!" + Convert.ToBase64String(Encoding.UTF8.GetBytes(sharedUrl.AbsoluteUri))
            .TrimEnd('=').Replace('/', '_').Replace('+', '-');
        using var document = await GetGraphDocumentAsync(
            httpClient, graphToken, $"{GraphBaseUrl}/shares/{shareId}/driveItem?$select=id,name,webUrl,folder,parentReference",
            cancellationToken);
        var item = document.RootElement;
        var folder = ReadFolder(item);
        if (!item.TryGetProperty("parentReference", out var parent) ||
            !parent.TryGetProperty("driveId", out var driveIdElement) ||
            string.IsNullOrWhiteSpace(driveIdElement.GetString()))
            throw new AssignmentImportException("Microsoft Graph could not identify the student's OneDrive.");

        return folder with { DriveId = driveIdElement.GetString()! };
    }

    private async Task<Dictionary<string, List<OneDriveFolder>>> FindCriterionFoldersAsync(
        HttpClient httpClient,
        string graphToken,
        OneDriveFolder rootFolder,
        CancellationToken cancellationToken)
    {
        var folders = CriterionCodes.ToDictionary(code => code, _ => new List<OneDriveFolder>(), StringComparer.Ordinal);
        await ScanFoldersAsync(httpClient, graphToken, rootFolder, 0, folders, cancellationToken);
        return folders;
    }

    private async Task ScanFoldersAsync(
        HttpClient httpClient,
        string graphToken,
        OneDriveFolder parentFolder,
        int depth,
        Dictionary<string, List<OneDriveFolder>> folders,
        CancellationToken cancellationToken)
    {
        if (depth >= MaximumFolderDepth) return;

        foreach (var item in await GetChildrenAsync(
            httpClient, graphToken, parentFolder.DriveId, parentFolder.Id, cancellationToken))
        {
            if (!item.TryGetProperty("folder", out _) ||
                !item.TryGetProperty("name", out var nameElement) ||
                string.IsNullOrWhiteSpace(nameElement.GetString()))
                continue;

            var name = nameElement.GetString()!;
            var folder = ReadFolder(item) with { DriveId = parentFolder.DriveId };
            foreach (var code in CriterionCodes)
            {
                if (name.StartsWith(code, StringComparison.Ordinal) &&
                    (name.Length == code.Length || char.IsWhiteSpace(name[code.Length])))
                    folders[code].Add(folder);
            }

            await ScanFoldersAsync(httpClient, graphToken, folder, depth + 1, folders, cancellationToken);
        }
    }

    private async Task<List<string>> GetChildFileNamesAsync(
        HttpClient httpClient,
        string graphToken,
        string driveId,
        string folderId,
        CancellationToken cancellationToken)
    {
        var names = new List<string>();
        foreach (var item in await GetChildrenAsync(httpClient, graphToken, driveId, folderId, cancellationToken))
        {
            if (item.TryGetProperty("file", out _) &&
                item.TryGetProperty("name", out var name) &&
                name.GetString() is { } fileName)
                names.Add(fileName);
        }

        return names;
    }

    private async Task<List<JsonElement>> GetChildrenAsync(
        HttpClient httpClient,
        string graphToken,
        string driveId,
        string folderId,
        CancellationToken cancellationToken)
    {
        var items = new List<JsonElement>();
        var nextUrl = $"{GraphBaseUrl}/drives/{Uri.EscapeDataString(driveId)}/items/{Uri.EscapeDataString(folderId)}/children?$select=id,name,webUrl,folder,file,parentReference";
        while (!string.IsNullOrWhiteSpace(nextUrl))
        {
            using var document = await GetGraphDocumentAsync(httpClient, graphToken, nextUrl, cancellationToken);
            if (document.RootElement.TryGetProperty("value", out var values) && values.ValueKind == JsonValueKind.Array)
                items.AddRange(values.EnumerateArray().Select(value => value.Clone()));
            nextUrl = document.RootElement.TryGetProperty("@odata.nextLink", out var nextLink)
                ? nextLink.GetString() ?? string.Empty
                : string.Empty;
            if (!string.IsNullOrEmpty(nextUrl) &&
                (!Uri.TryCreate(nextUrl, UriKind.Absolute, out var nextUri) ||
                 nextUri.Host != "graph.microsoft.com" || nextUri.Scheme != Uri.UriSchemeHttps))
                throw new AssignmentImportException("Microsoft Graph returned an unexpected paging URL.");
        }

        return items;
    }

    private async Task<List<MoodleFile>> GetMoodleWordFilesAsync(
        HttpClient httpClient,
        string moodleToken,
        CancellationToken cancellationToken)
    {
        var files = new List<MoodleFile>();
        var seenUrls = new HashSet<string>(StringComparer.Ordinal);
        foreach (var courseId in CourseIds)
        {
            var query = $"wstoken={Uri.EscapeDataString(moodleToken)}" +
                        "&wsfunction=core_course_get_contents&moodlewsrestformat=json" +
                        $"&courseid={courseId}";
            using var response = await httpClient.GetAsync(
                $"https://{MoodleHost}/webservice/rest/server.php?{query}", cancellationToken);
            if (!response.IsSuccessStatusCode)
                throw new AssignmentImportException($"Could not retrieve course {courseId} (HTTP {(int)response.StatusCode}).");

            using var document = await JsonDocument.ParseAsync(
                await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
            if (document.RootElement.ValueKind != JsonValueKind.Array)
            {
                var message = document.RootElement.TryGetProperty("message", out var errorMessage)
                    ? errorMessage.GetString()
                    : null;
                throw new AssignmentImportException(message ?? $"Moodle returned an invalid response for course {courseId}.");
            }

            foreach (var section in document.RootElement.EnumerateArray())
            {
                if (!section.TryGetProperty("modules", out var modules) || modules.ValueKind != JsonValueKind.Array) continue;
                foreach (var module in modules.EnumerateArray())
                {
                    if (!module.TryGetProperty("contents", out var contents) || contents.ValueKind != JsonValueKind.Array) continue;
                    foreach (var content in contents.EnumerateArray())
                    {
                        if (!content.TryGetProperty("filename", out var fileNameElement) ||
                            !content.TryGetProperty("fileurl", out var fileUrlElement))
                            continue;

                        var fileName = fileNameElement.GetString();
                        var fileUrl = fileUrlElement.GetString();
                        if (string.IsNullOrWhiteSpace(fileName) ||
                            !fileName.EndsWith(".docx", StringComparison.OrdinalIgnoreCase) ||
                            string.IsNullOrWhiteSpace(fileUrl) ||
                            !seenUrls.Add(fileUrl))
                            continue;

                        files.Add(new MoodleFile(fileName, fileUrl));
                    }
                }
            }
        }

        return files;
    }

    private async Task<byte[]> DownloadMoodleFileAsync(
        HttpClient httpClient,
        string moodleToken,
        MoodleFile file,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(file.Url, UriKind.Absolute, out var fileUri) ||
            fileUri.Scheme != Uri.UriSchemeHttps ||
            !string.Equals(fileUri.Host, MoodleHost, StringComparison.OrdinalIgnoreCase))
            throw new AssignmentImportException("The Moodle file URL was not on the approved course host.");

        var builder = new UriBuilder(fileUri);
        if (!builder.Query.Contains("token=", StringComparison.OrdinalIgnoreCase))
            builder.Query = string.IsNullOrEmpty(builder.Query)
                ? $"token={Uri.EscapeDataString(moodleToken)}"
                : $"{builder.Query.TrimStart('?')}&token={Uri.EscapeDataString(moodleToken)}";

        using var response = await httpClient.GetAsync(
            builder.Uri, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new AssignmentImportException($"Could not download the Moodle document (HTTP {(int)response.StatusCode}).");
        if (response.Content.Headers.ContentLength > MaximumDocumentSize)
            throw new AssignmentImportException("The Word document exceeds the 15 MB import limit.");

        await using var input = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var output = new MemoryStream();
        var buffer = new byte[81920];
        int bytesRead;
        while ((bytesRead = await input.ReadAsync(buffer, cancellationToken)) > 0)
        {
            if (output.Length + bytesRead > MaximumDocumentSize)
                throw new AssignmentImportException("The Word document exceeds the 15 MB import limit.");
            await output.WriteAsync(buffer.AsMemory(0, bytesRead), cancellationToken);
        }

        return output.ToArray();
    }

    private static string ReadWordText(byte[] content)
    {
        using var stream = new MemoryStream(content, writable: false);
        using var document = WordprocessingDocument.Open(stream, false);
        var body = document.MainDocumentPart?.Document?.Body;
        return body?.InnerText
            ?? throw new AssignmentImportException("The downloaded file is not a readable Word document.");
    }

    private static string? FindCriterionCode(string text)
    {
        var matches = CriterionCodePattern.Matches(text)
            .Select(match => match.Value)
            .Where(CriterionCodes.Contains)
            .Distinct(StringComparer.Ordinal)
            .Take(2)
            .ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }

    private async Task<OneDriveFile> UploadToOneDriveAsync(
        HttpClient httpClient,
        string graphToken,
        string driveId,
        string folderId,
        string fileName,
        byte[] content,
        CancellationToken cancellationToken)
    {
        var url = $"{GraphBaseUrl}/drives/{Uri.EscapeDataString(driveId)}/items/{Uri.EscapeDataString(folderId)}:/{Uri.EscapeDataString(fileName)}:/content?@microsoft.graph.conflictBehavior=fail";
        using var request = new HttpRequestMessage(HttpMethod.Put, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", graphToken);
        request.Content = new ByteArrayContent(content);
        request.Content.Headers.ContentType = new MediaTypeHeaderValue(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        using var response = await httpClient.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new AssignmentImportException($"Could not upload {fileName} to OneDrive (HTTP {(int)response.StatusCode}).");

        using var document = await JsonDocument.ParseAsync(
            await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
        var webUrl = document.RootElement.TryGetProperty("webUrl", out var urlElement)
            ? urlElement.GetString()
            : null;
        if (string.IsNullOrWhiteSpace(webUrl))
            throw new AssignmentImportException($"OneDrive did not return a link for {fileName}.");

        return new OneDriveFile(webUrl);
    }

    private async Task<JsonDocument> GetGraphDocumentAsync(
        HttpClient httpClient,
        string graphToken,
        string url,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps ||
            !string.Equals(uri.Host, "graph.microsoft.com", StringComparison.OrdinalIgnoreCase))
            throw new AssignmentImportException("An unexpected Microsoft Graph URL was provided.");

        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", graphToken);
        using var response = await httpClient.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new AssignmentImportException($"Microsoft Graph request failed (HTTP {(int)response.StatusCode}).");
        return await JsonDocument.ParseAsync(
            await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
    }

    private static OneDriveFolder ReadFolder(JsonElement item)
    {
        if (!item.TryGetProperty("folder", out _) ||
            !item.TryGetProperty("id", out var idElement) ||
            string.IsNullOrWhiteSpace(idElement.GetString()))
            throw new AssignmentImportException("The configured OneDrive link does not point to a folder.");

        var name = item.TryGetProperty("name", out var nameElement) ? nameElement.GetString() ?? string.Empty : string.Empty;
        var webUrl = item.TryGetProperty("webUrl", out var webUrlElement) ? webUrlElement.GetString() : null;
        return new OneDriveFolder(idElement.GetString()!, name, webUrl, string.Empty);
    }

    private string RequiredSetting(string key)
    {
        var value = configuration[key];
        if (!string.IsNullOrWhiteSpace(value)) return value;
        throw new AssignmentImportException(
            $"The local API setting '{key.Replace("AssignmentImport:", "AssignmentImport__", StringComparison.Ordinal)}' is required.",
            StatusCodes.Status503ServiceUnavailable);
    }

    private sealed record MoodleFile(string Name, string Url);
    private sealed record OneDriveFolder(string Id, string Name, string? WebUrl, string DriveId);
    private sealed record OneDriveFile(string WebUrl);
}

public sealed record AssignmentImportItem(string Name, string Status, string? CriterionCode, string? Message);
public sealed record AssignmentImportResult(
    int UploadedCount,
    IReadOnlyList<AssignmentImportItem> Items,
    IReadOnlyList<StudentFileResponse> UploadedFiles);

public sealed class AssignmentImportException(string message, int statusCode = StatusCodes.Status502BadGateway)
    : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
