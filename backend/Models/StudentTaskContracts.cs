using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

public sealed class SaveStudentTaskRequest
{
    [Range(1, int.MaxValue)]
    public int StudentId { get; init; }

    [Required, StringLength(200)]
    public string Type { get; init; } = string.Empty;

    [Range(typeof(decimal), "0", "9999999999")]
    public decimal Price { get; init; }

    [StringLength(4000)]
    public string? Note { get; init; }
}

public sealed record StudentTaskResponse(int Id, int StudentId, string Type, decimal Price, string? Note)
{
    public static StudentTaskResponse From(StudentTask task) => new(
        task.Id,
        task.StudentId,
        task.Type,
        task.Price,
        task.Note);
}
