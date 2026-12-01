package com.besuge.api.repository;

import com.besuge.api.model.GroupEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface GroupRepository extends JpaRepository<GroupEntity, Long> {

    @Query("SELECT g FROM GroupEntity g JOIN g.members gm WHERE gm.user.id = :userId ORDER BY g.updatedAt DESC")
    List<GroupEntity> findGroupsForUser(@Param("userId") Long userId);

    List<GroupEntity> findAllByOrderByUpdatedAtDesc();
}
