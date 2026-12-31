using System.ComponentModel.DataAnnotations;
using LujProj.Models;
using LujProj.Services;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace LujProj.Endpoints;

public static class DocumentEndpoints
{
    private const string WordContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    public static IEndpointRouteBuilder MapDocumentEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/documents/generate", GenerateAsync)
            .WithName("GenerateEvaluationDocument")
            .RequireAuthorization(AdminSession.StudentsOrProcedures)
            .WithSummary("Generates an evaluation Word document from the project template.")
            .WithDescription("Fills the evaluation template and replaces supplied evidence markers with external hyperlinks.")
            .Produces(StatusCodes.Status200OK, contentType: WordContentType)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status500InternalServerError);

        return endpoints;
    }

    private static async Task<Results<FileContentHttpResult, BadRequest<ProblemDetails>>> GenerateAsync(
        GenerateEvaluationDocumentRequest request,
        IDocumentGenerationService documentGenerationService,
        CancellationToken cancellationToken)
    {
        var validationResults = new List<ValidationResult>();
        if (!Validator.TryValidateObject(request, new ValidationContext(request), validationResults, validateAllProperties: true))
        {
            var errors = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var result in validationResults)
            {
                var members = result.MemberNames.DefaultIfEmpty(string.Empty);
                foreach (var member in members)
                {
                    if (!errors.TryGetValue(member, out var messages))
                    {
                        messages = [];
                        errors[member] = messages;
                    }

                    messages.Add(result.ErrorMessage ?? "The value is invalid.");
                }
            }

            return BadRequest(new ValidationProblemDetails(
                errors.ToDictionary(entry => entry.Key, entry => entry.Value.ToArray()))
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "The evaluation request is invalid.",
            });
        }

        try
        {
            var generated = await documentGenerationService.GenerateAsync(request, cancellationToken);
            return TypedResults.File(generated.Content, WordContentType, generated.FileName);
        }
        catch (ArgumentException exception)
        {
            return BadRequest(new ValidationProblemDetails(new Dictionary<string, string[]>
            {
                ["links"] = [exception.Message],
            })
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "One or more document links are invalid.",
            });
        }
    }

    private static BadRequest<ProblemDetails> BadRequest(ProblemDetails details)
    {
        return TypedResults.BadRequest<ProblemDetails>(details);
    }
}
