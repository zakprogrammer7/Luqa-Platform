using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

/// <summary>A kind of work done for students, such as writing an article.</summary>
public sealed class Procedure
{
    public int Id { get; set; }
    public required string Name { get; set; }

    /// <summary>Set only for a procedure that has its own work in the program, such as "assessment".</summary>
    public string? Code { get; set; }

    /// <summary>The students this procedure is done for.</summary>
    public ICollection<Student> Students { get; } = new List<Student>();
}

public sealed class CreateProcedureRequest
{
    [Required, StringLength(200)]
    public string Name { get; init; } = string.Empty;
}

public sealed record ProcedureResponse(int Id, string Name, string? Code);
