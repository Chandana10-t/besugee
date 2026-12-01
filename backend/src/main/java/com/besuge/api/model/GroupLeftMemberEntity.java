package com.besuge.api.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "group_left_members",
    uniqueConstraints = {
        @UniqueConstraint(name = "uq_group_left_user", columnNames = {"group_id", "user_id"})
    }
)
public class GroupLeftMemberEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "group_id", nullable = false, foreignKey = @ForeignKey(name = "fk_glm_group"))
    private GroupEntity group;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false, foreignKey = @ForeignKey(name = "fk_glm_user"))
    private UserEntity user;

    @Column(name = "left_at", nullable = false, updatable = false)
    private Instant leftAt;

    @PrePersist
    protected void onCreate() {
        leftAt = Instant.now();
    }

    public Long getId() { return id; }
    public GroupEntity getGroup() { return group; }
    public void setGroup(GroupEntity group) { this.group = group; }
    public UserEntity getUser() { return user; }
    public void setUser(UserEntity user) { this.user = user; }
    public Instant getLeftAt() { return leftAt; }
}
