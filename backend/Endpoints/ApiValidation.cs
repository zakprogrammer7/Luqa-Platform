using System.ComponentModel.DataAnnotations;

namespace LujProj.Endpoints;

internal static class ApiValidation
{
    public static Dictionary<string, string[]>? Validate(object value)
    {
        var results = new List<ValidationResult>();
        if (Validator.TryValidateObject(value, new ValidationContext(value), results, validateAllProperties: true))
        {
            return null;
        }

        return results
            .SelectMany(result => result.MemberNames.DefaultIfEmpty(string.Empty)
                .Select(member => new { Member = member, Message = result.ErrorMessage ?? "The value is invalid." }))
            .GroupBy(item => item.Member, StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.Select(item => item.Message).ToArray());
    }

    public static void AddHttpUrlError(
        Dictionary<string, string[]> errors,
        string field,
        string? value,
        bool required)
    {
        if ((required && string.IsNullOrWhiteSpace(value)) ||
            (!string.IsNullOrWhiteSpace(value) && !IsHttpUrl(value)))
        {
            errors[field] = ["Enter a valid HTTP or HTTPS URL."];
        }
    }

    private static bool IsHttpUrl(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
}
