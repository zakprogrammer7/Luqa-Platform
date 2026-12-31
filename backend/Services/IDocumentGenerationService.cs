using LujProj.Models;

namespace LujProj.Services;

public interface IDocumentGenerationService
{
    Task<GeneratedDocument> GenerateAsync(
        GenerateEvaluationDocumentRequest request,
        CancellationToken cancellationToken);
}

public sealed record GeneratedDocument(byte[] Content, string FileName);
